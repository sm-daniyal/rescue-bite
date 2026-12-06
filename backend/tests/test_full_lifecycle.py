import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.main import app
from app.models import MenuItem, Restaurant
from app.services.auth_service import create_jwt, hash_secret, verify_jwt, verify_secret
from app.services.razorpay_service import compute_checkout_signature


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


@pytest.mark.parametrize("secret_len", [4, 6, 12, 20])
def test_pbkdf2_hash_and_verify_roundtrip(secret_len: int):
    raw = "A" * secret_len
    hashed = hash_secret(raw)
    assert hashed.startswith("pbkdf2_sha256$")
    assert verify_secret(raw, hashed) is True
    assert verify_secret(raw + "x", hashed) is False
    assert verify_secret(raw, "plain_broken_hash") is False


@pytest.mark.parametrize(
    ("claims", "exp_hours", "expected_valid"),
    [
        ({"sub": 1, "role": "student"}, 1, True),
        ({"sub": 5, "restaurant_id": 5, "role": "partner"}, 24, True),
        ({"sub": 1, "role": "student"}, -1, False),
        ({"sub": 1, "role": "student"}, 0, False),
    ],
)
def test_jwt_create_and_expiry(claims: dict, exp_hours: int, expected_valid: bool):
    tok = create_jwt(claims, expires_hours=exp_hours)
    parsed = verify_jwt(tok)
    if expected_valid:
        assert parsed is not None and parsed["sub"] == claims["sub"]
    else:
        assert parsed is None


def test_tampered_jwt_rejected():
    tok = create_jwt({"sub": 42, "role": "student"}, expires_hours=1)
    h, p, s = tok.split(".")
    bad_tok = f"{h}.{p}.{'A' * len(s)}"
    assert verify_jwt(bad_tok) is None
    assert verify_jwt("invalid") is None


@pytest.mark.asyncio
async def test_full_end_to_end_multi_actor_lifecycle():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as partner, AsyncClient(
        transport=transport, base_url="http://test"
    ) as student:
        # 1. Seed clean kitchen + veg item
        async with app_db.AsyncSessionLocal() as session:
            rest = Restaurant(
                name="Lifecycle Kitchen",
                lat=13.931,
                lng=75.568,
                cuisine_type="South Indian",
                partner_passcode_hash=hash_secret("888888"),
            )
            session.add(rest)
            await session.flush()
            item = MenuItem(
                restaurant_id=rest.id,
                name="Idli Vada Combo",
                base_price=45,
                category="Breakfast",
                is_vegetarian=True,
            )
            session.add(item)
            await session.commit()
            rest_id = rest.id
            item_id = item.id

        # 2. Partner logs in and publishes surplus
        assert (
            await partner.post("/auth/partner/login", json={"restaurant_id": rest_id, "passcode": "888888"})
        ).status_code == 200
        pub = await partner.post(
            f"/restaurants/{rest_id}/surplus",
            json={"item_id": item_id, "quantity": 3, "window_minutes": 45, "discount_pct": 40},
        )
        assert pub.status_code == 201
        deal_id = pub.json()["id"]

        # 3. Student logs in via email OTP
        otp_req = await student.post("/auth/student/request-otp", json={"email": "e2e@jnnce.ac.in"})
        otp = otp_req.json()["dev_otp"]
        stu_login = await student.post(
            "/auth/student/verify-otp",
            json={"email": "e2e@jnnce.ac.in", "code": otp, "name": "E2E Student", "is_vegetarian": True},
        )
        assert stu_login.status_code == 200

        # 4. Student reserves 1 portion & completes Razorpay verify
        chk = (await student.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 1})).json()
        res_id = chk["reservation"]["id"]
        order_id = chk["razorpay_order_id"]
        sig = compute_checkout_signature(order_id, f"pay_e2e_{res_id}", "dev_razorpay_test_secret")
        verified = (
            await student.post(
                "/payments/razorpay/verify",
                json={
                    "reservation_id": res_id,
                    "razorpay_order_id": order_id,
                    "razorpay_payment_id": f"pay_e2e_{res_id}",
                    "razorpay_signature": sig,
                },
            )
        ).json()
        assert verified["restaurant_name"] == "Lifecycle Kitchen"
        pin = verified["pickup_code"]
        assert pin is not None

        # 5. Partner confirms & completes with student's PIN
        assert (await partner.patch(f"/reservations/{res_id}/confirm")).status_code == 200
        assert (
            await partner.patch(f"/reservations/{res_id}/complete", json={"pickup_code": pin})
        ).status_code == 200

        # 6. Impact count updated cleanly in GET /deals/windows
        win = (await student.get("/deals/windows")).json()
        assert win["completed_meals_count"] >= 1

        # 7. Logout clears cookie
        assert (await student.post("/auth/logout")).status_code == 204
        assert (await student.get("/auth/student/me")).status_code == 401
