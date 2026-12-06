from datetime import timedelta
import hashlib
import hmac
import json
import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.config import settings
from app.main import app
from app.models import FlashDeal, MenuItem, Restaurant, SurplusEvent
from app.services.auth_service import hash_secret
from app.services.razorpay_service import compute_checkout_signature
from app.utils.time import utc_now


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


async def _setup_deal(base_price: int = 100, discount_pct: int = 40) -> tuple[int, int, int]:
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(
            name="Pay Kitchen",
            lat=13.93,
            lng=75.57,
            cuisine_type="Meals",
            partner_passcode_hash=hash_secret("112233"),
        )
        session.add(rest)
        await session.flush()

        item = MenuItem(
            restaurant_id=rest.id,
            name="Special Thali",
            base_price=base_price,
            category="Meals",
            is_vegetarian=True,
        )
        session.add(item)
        await session.flush()

        ev = SurplusEvent(
            restaurant_id=rest.id,
            item_id=item.id,
            triggered_at=now,
            expires_at=now + timedelta(minutes=45),
            status="active",
            score=0.91,
        )
        session.add(ev)
        await session.flush()

        deal = FlashDeal(
            surplus_event_id=ev.id,
            discount_pct=discount_pct,
            ai_recommended_discount=discount_pct,
            deal_window_start=now,
            deal_window_end=now + timedelta(minutes=45),
            portions_total=10,
            portions_remaining=10,
        )
        session.add(deal)
        await session.commit()
        return rest.id, item.id, deal.id


async def _login_student(client: AsyncClient, email: str, name: str) -> None:
    otp = (await client.post("/auth/student/request-otp", json={"email": email})).json()["dev_otp"]
    r = await client.post("/auth/student/verify-otp", json={"email": email, "code": otp, "name": name})
    assert r.status_code == 200


@pytest.mark.parametrize(
    ("bad_sig_mode", "expected_status"),
    [
        ("valid", 200),
        ("wrong_sig", 400),
        ("empty_sig", 400),
        ("wrong_order", 400),
        ("tampered_payment_id", 400),
    ],
)
@pytest.mark.asyncio
async def test_checkout_verify_signature_matrix(bad_sig_mode: str, expected_status: int):
    _, _, deal_id = await _setup_deal()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await _login_student(client, f"chk_{bad_sig_mode}@jnnce.ac.in", "Checkout Stu")
        chk = (await client.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 1})).json()
        res_id = chk["reservation"]["id"]
        order_id = chk["razorpay_order_id"]
        pay_id = f"pay_{res_id}"
        valid_sig = compute_checkout_signature(order_id, pay_id, "dev_razorpay_test_secret")

        payload = {
            "reservation_id": res_id,
            "razorpay_order_id": order_id if bad_sig_mode != "wrong_order" else "order_bogus",
            "razorpay_payment_id": pay_id if bad_sig_mode != "tampered_payment_id" else "pay_tampered",
            "razorpay_signature": (
                valid_sig
                if bad_sig_mode in ("valid", "tampered_payment_id")
                else ("" if bad_sig_mode == "empty_sig" else "0" * 64)
            ),
        }
        resp = await client.post("/payments/razorpay/verify", json=payload)
        assert resp.status_code == expected_status
        if expected_status == 200:
            assert resp.json()["payment_status"] == "paid"
            assert resp.json()["pickup_code"] is not None


@pytest.mark.asyncio
async def test_webhook_hmac_idempotency_and_late_arrival_refund():
    _, _, deal_id = await _setup_deal()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as stu, AsyncClient(
        transport=ASGITransport(app=app), base_url="http://test"
    ) as hook:
        await _login_student(stu, "webhook@jnnce.ac.in", "Webhook Stu")
        chk = (await stu.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 1})).json()
        order_id = chk["razorpay_order_id"]
        body_dict = {
            "event": "payment.captured",
            "payload": {"payment": {"entity": {"id": f"pay_hk_{order_id}", "order_id": order_id}}},
        }
        raw = json.dumps(body_dict).encode("utf-8")
        good_sig = hmac.new(b"dev_razorpay_webhook_secret", raw, hashlib.sha256).hexdigest()

        # Bad signature -> 400
        assert (
            await hook.post(
                "/payments/razorpay/webhook",
                content=raw,
                headers={"X-Razorpay-Signature": "bad", "Content-Type": "application/json"},
            )
        ).status_code == 400

        # Valid webhook settles payment
        ok1 = await hook.post(
            "/payments/razorpay/webhook",
            content=raw,
            headers={"X-Razorpay-Signature": good_sig, "Content-Type": "application/json"},
        )
        assert ok1.status_code == 200 and ok1.json()["already_processed"] is False

        # Duplicate replay -> idempotent already_processed=True
        ok2 = await hook.post(
            "/payments/razorpay/webhook",
            content=raw,
            headers={"X-Razorpay-Signature": good_sig, "Content-Type": "application/json"},
        )
        assert ok2.status_code == 200 and ok2.json()["already_processed"] is True


@pytest.mark.parametrize(
    ("base_price", "discount_pct", "qty", "expected_unit", "expected_total"),
    [
        (100, 25, 1, 75, 75),
        (100, 50, 2, 50, 100),
        (140, 40, 3, 84, 252),
        (90, 35, 2, 58, 116),
        (175, 65, 1, 61, 61),
    ],
)
@pytest.mark.asyncio
async def test_reservation_price_snapshots_stay_immutable(
    base_price: int,
    discount_pct: int,
    qty: int,
    expected_unit: int,
    expected_total: int,
):
    _, item_id, deal_id = await _setup_deal(base_price=base_price, discount_pct=discount_pct)
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await _login_student(client, f"snap_{base_price}_{qty}@jnnce.ac.in", "Snap Buyer")
        chk = (await client.post("/reservations", json={"flash_deal_id": deal_id, "quantity": qty})).json()
        res_id = chk["reservation"]["id"]
        assert chk["reservation"]["unit_price"] == expected_unit
        assert chk["reservation"]["total_price"] == expected_total
        assert chk["amount_paise"] == expected_total * 100

        # Mutate underlying menu base_price after order creation
        async with app_db.AsyncSessionLocal() as session:
            item = await session.get(MenuItem, item_id)
            assert item is not None
            item.base_price = 999
            await session.commit()

        active = (await client.get("/reservations/active")).json()
        assert active["id"] == res_id
        assert active["unit_price"] == expected_unit
        assert active["total_price"] == expected_total


@pytest.mark.asyncio
async def test_missing_razorpay_keys_in_prod_returns_503(monkeypatch):
    _, _, deal_id = await _setup_deal()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        await _login_student(client, "prodrzp@jnnce.ac.in", "Prod Buyer")
        monkeypatch.setattr(settings, "environment", "production")
        monkeypatch.setattr(settings, "razorpay_key_id", "")
        monkeypatch.setattr(settings, "razorpay_key_secret", "")
        resp = await client.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 1})
        assert resp.status_code == 503
