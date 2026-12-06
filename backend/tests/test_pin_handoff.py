from datetime import timedelta
import secrets
import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.main import app
from app.models import FlashDeal, MenuItem, Reservation, Restaurant, Student, SurplusEvent
from app.services.auth_service import hash_secret
from app.utils.time import utc_now


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


async def _seed_reservation_state(
    res_status: str = "confirmed",
    payment_status: str = "paid",
    pickup_code: str = "4829",
) -> tuple[int, int]:
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(
            name="PIN Guard Kitchen",
            lat=13.93,
            lng=75.57,
            cuisine_type="Darshini",
            partner_passcode_hash=hash_secret("777777"),
        )
        session.add(rest)
        await session.flush()

        item = MenuItem(
            restaurant_id=rest.id,
            name="Rava Onion Dosa",
            base_price=70,
            category="Snacks",
            is_vegetarian=True,
        )
        session.add(item)
        await session.flush()

        student = Student(
            name="PIN Student",
            email=f"pin_{res_status}_{payment_status}_{secrets.token_hex(6)}@jnnce.ac.in",
            email_verified=True,
            department="CSE",
        )
        session.add(student)
        await session.flush()

        ev = SurplusEvent(
            restaurant_id=rest.id,
            item_id=item.id,
            triggered_at=now,
            expires_at=now + timedelta(minutes=45),
            status="active",
            score=0.9,
        )
        session.add(ev)
        await session.flush()

        deal = FlashDeal(
            surplus_event_id=ev.id,
            discount_pct=40,
            ai_recommended_discount=40,
            deal_window_start=now,
            deal_window_end=now + timedelta(minutes=45),
            portions_total=5,
            portions_remaining=4,
        )
        session.add(deal)
        await session.flush()

        res = Reservation(
            flash_deal_id=deal.id,
            student_id=student.id,
            quantity=1,
            status=res_status,
            payment_method="razorpay_upi",
            payment_status=payment_status,
            pickup_code=pickup_code,
            unit_price_snapshot=42,
            total_price_snapshot=42,
            created_at=now,
            pickup_deadline=now + timedelta(minutes=15),
        )
        session.add(res)
        await session.commit()
        return rest.id, res.id


@pytest.mark.parametrize(
    ("submitted_pin", "expected_code"),
    [
        ("4829", 200),
        ("4828", 403),
        ("0000", 403),
        ("9999", 403),
        ("482 ", 422),
        ("123", 422),
        ("", 422),
        ("123456789", 422),
    ],
)
@pytest.mark.asyncio
async def test_pin_verification_matrix(submitted_pin: str, expected_code: int):
    rest_id, res_id = await _seed_reservation_state(res_status="confirmed", payment_status="paid", pickup_code="4829")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as partner:
        assert (
            await partner.post("/auth/partner/login", json={"restaurant_id": rest_id, "passcode": "777777"})
        ).status_code == 200
        resp = await partner.patch(f"/reservations/{res_id}/complete", json={"pickup_code": submitted_pin})
        assert resp.status_code == expected_code


@pytest.mark.asyncio
async def test_five_wrong_pin_attempts_locks_handoff():
    rest_id, res_id = await _seed_reservation_state(res_status="confirmed", payment_status="paid", pickup_code="5512")
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as partner:
        assert (
            await partner.post("/auth/partner/login", json={"restaurant_id": rest_id, "passcode": "777777"})
        ).status_code == 200
        for wrong in ("1111", "2222", "3333", "4444", "6666"):
            r = await partner.patch(f"/reservations/{res_id}/complete", json={"pickup_code": wrong})
            assert r.status_code == 403

        # 6th attempt even with real PIN stays locked (423)
        locked = await partner.patch(f"/reservations/{res_id}/complete", json={"pickup_code": "5512"})
        assert locked.status_code == 423


@pytest.mark.parametrize(
    ("initial_status", "action", "expected_code"),
    [
        ("awaiting_payment", "confirm", 409),
        ("awaiting_payment", "reject", 409),
        ("awaiting_payment", "complete", 400),
        ("pending", "confirm", 200),
        ("pending", "reject", 200),
        ("pending", "complete", 200),
        ("confirmed", "confirm", 409),
        ("confirmed", "reject", 200),
        ("confirmed", "complete", 200),
        ("rejected", "confirm", 409),
        ("rejected", "reject", 409),
        ("rejected", "complete", 400),
        ("completed", "confirm", 409),
        ("completed", "reject", 409),
        ("completed", "complete", 400),
        ("no_show", "confirm", 409),
        ("payment_expired", "reject", 409),
        ("payment_expired", "complete", 400),
    ],
)
@pytest.mark.asyncio
async def test_reservation_state_transition_matrix(initial_status: str, action: str, expected_code: int):
    rest_id, res_id = await _seed_reservation_state(
        res_status=initial_status,
        payment_status="paid" if initial_status in ("pending", "confirmed", "completed") else "pending",
        pickup_code="4829",
    )
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as partner:
        assert (
            await partner.post("/auth/partner/login", json={"restaurant_id": rest_id, "passcode": "777777"})
        ).status_code == 200
        if action == "confirm":
            resp = await partner.patch(f"/reservations/{res_id}/confirm")
        elif action == "reject":
            resp = await partner.patch(f"/reservations/{res_id}/reject", json={"rejection_reason": "item_unavailable"})
        else:
            resp = await partner.patch(f"/reservations/{res_id}/complete", json={"pickup_code": "4829"})
        assert resp.status_code == expected_code
