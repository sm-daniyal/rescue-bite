import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.main import app
from app.models import FlashDeal, MenuItem, Restaurant, SurplusEvent
from app.services.auth_service import hash_secret
from app.services.razorpay_service import compute_checkout_signature
from app.utils.time import utc_now
from datetime import timedelta


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


async def _login_student(client: AsyncClient, email: str, name: str) -> dict:
    r_otp = await client.post("/auth/student/request-otp", json={"email": email})
    assert r_otp.status_code == 200
    dev_otp = r_otp.json()["dev_otp"]
    assert dev_otp is not None
    r_ver = await client.post(
        "/auth/student/verify-otp",
        json={"email": email, "code": dev_otp, "name": name, "department": "CSE", "is_vegetarian": True},
    )
    assert r_ver.status_code == 200
    return r_ver.json()


@pytest.mark.asyncio
async def test_deals_and_reservations_flow():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as student_client, AsyncClient(
        transport=transport, base_url="http://test"
    ) as partner_client:
        now = utc_now()
        async with app_db.AsyncSessionLocal() as session:
            rest = Restaurant(
                name="Shivani Delicacy",
                lat=13.9300,
                lng=75.5700,
                cuisine_type="South Indian",
                avg_prep_time_min=10,
                reliability_score=0.95,
                partner_passcode_hash=hash_secret("123456"),
            )
            session.add(rest)
            await session.flush()

            item = MenuItem(
                restaurant_id=rest.id,
                name="Masala Dosa",
                base_price=60,
                category="Snacks",
                is_vegetarian=True,
            )
            session.add(item)
            await session.flush()

            event = SurplusEvent(
                restaurant_id=rest.id,
                item_id=item.id,
                triggered_at=now,
                expires_at=now + timedelta(minutes=45),
                status="active",
                score=0.82,
            )
            session.add(event)
            await session.flush()

            deal = FlashDeal(
                surplus_event_id=event.id,
                discount_pct=50,
                ai_recommended_discount=50,
                gemini_reasoning_snippet="Post-lunch excess clearance.",
                deal_window_start=now,
                deal_window_end=now + timedelta(minutes=45),
                portions_total=5,
                portions_remaining=5,
            )
            session.add(deal)
            await session.commit()
            deal_id = deal.id
            restaurant_id = rest.id

        student = await _login_student(student_client, "rahul@jnnce.ac.in", "Rahul Sharma")
        r_partner_login = await partner_client.post(
            "/auth/partner/login",
            json={"restaurant_id": restaurant_id, "passcode": "123456"},
        )
        assert r_partner_login.status_code == 200

        # 1. GET /deals shows portions_remaining
        resp_deals = await student_client.get("/deals")
        assert resp_deals.status_code == 200
        found = next((d for d in resp_deals.json() if d["id"] == deal_id), None)
        assert found is not None
        assert found["portions_remaining"] == 5

        # 2. POST /reservations atomically decrements portions_remaining & creates Razorpay order
        resp_res = await student_client.post(
            "/reservations",
            json={"flash_deal_id": deal_id, "quantity": 2, "payment_method": "razorpay_upi"},
        )
        assert resp_res.status_code == 201
        checkout = resp_res.json()
        res_id = checkout["reservation"]["id"]
        order_id = checkout["razorpay_order_id"]
        assert checkout["reservation"]["status"] == "awaiting_payment"
        assert checkout["reservation"]["pickup_code"] is None

        # Duplicate hold fails with 409
        resp_dup = await student_client.post(
            "/reservations",
            json={"flash_deal_id": deal_id, "quantity": 1, "payment_method": "razorpay_upi"},
        )
        assert resp_dup.status_code == 409

        # 3. Verify Razorpay payment unlocks student PIN
        payment_id = f"pay_test_{res_id}"
        sig = compute_checkout_signature(order_id, payment_id, "dev_razorpay_test_secret")
        resp_verify = await student_client.post(
            "/payments/razorpay/verify",
            json={
                "reservation_id": res_id,
                "razorpay_order_id": order_id,
                "razorpay_payment_id": payment_id,
                "razorpay_signature": sig,
            },
        )
        assert resp_verify.status_code == 200
        paid_res = resp_verify.json()
        assert paid_res["status"] == "pending"
        assert paid_res["payment_status"] == "paid"
        student_pin = paid_res["pickup_code"]
        assert student_pin is not None and len(student_pin) == 4
        assert paid_res["restaurant_name"] == "Shivani Delicacy"

        # 4. GET /reservations/active recovers reservation across reload
        resp_active = await student_client.get("/reservations/active")
        assert resp_active.status_code == 200
        assert resp_active.json()["id"] == res_id
        assert resp_active.json()["pickup_code"] == student_pin

        # 5. Partner dashboard must WITHHOLD pickup_code
        resp_dash = await partner_client.get(f"/restaurants/{restaurant_id}/dashboard")
        assert resp_dash.status_code == 200
        pending = next(r for r in resp_dash.json()["pending_reservations"] if r["id"] == res_id)
        assert "pickup_code" not in pending

        # 6. Partner confirms and completes ONLY with matching PIN
        resp_confirm = await partner_client.patch(f"/reservations/{res_id}/confirm")
        assert resp_confirm.status_code == 200
        assert resp_confirm.json()["status"] == "confirmed"

        resp_wrong_pin = await partner_client.patch(
            f"/reservations/{res_id}/complete",
            json={"pickup_code": "0000" if student_pin != "0000" else "9999"},
        )
        assert resp_wrong_pin.status_code == 403

        resp_complete = await partner_client.patch(
            f"/reservations/{res_id}/complete",
            json={"pickup_code": student_pin},
        )
        assert resp_complete.status_code == 200
        assert resp_complete.json()["status"] == "completed"
        assert student["email_verified"] is True


@pytest.mark.asyncio
async def test_reservation_rejection_restocks_and_refunds():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as student_client, AsyncClient(
        transport=transport, base_url="http://test"
    ) as partner_client:
        now = utc_now()
        async with app_db.AsyncSessionLocal() as session:
            rest = Restaurant(
                name="City Tiffin",
                lat=13.9310,
                lng=75.5710,
                cuisine_type="Darshini",
                partner_passcode_hash=hash_secret("654321"),
            )
            session.add(rest)
            await session.flush()

            item = MenuItem(
                restaurant_id=rest.id,
                name="Idli Vada",
                base_price=40,
                category="Breakfast",
                is_vegetarian=True,
            )
            session.add(item)
            await session.flush()

            event = SurplusEvent(
                restaurant_id=rest.id,
                item_id=item.id,
                triggered_at=now,
                expires_at=now + timedelta(minutes=30),
                status="active",
                score=0.75,
            )
            session.add(event)
            await session.flush()

            deal = FlashDeal(
                surplus_event_id=event.id,
                discount_pct=50,
                ai_recommended_discount=50,
                deal_window_start=now,
                deal_window_end=now + timedelta(minutes=30),
                portions_total=4,
                portions_remaining=4,
            )
            session.add(deal)
            await session.commit()
            deal_id = deal.id
            rest_id = rest.id

        await _login_student(student_client, "ayesha@jnnce.ac.in", "Ayesha Khan")
        assert (
            await partner_client.post(
                "/auth/partner/login", json={"restaurant_id": rest_id, "passcode": "654321"}
            )
        ).status_code == 200

        checkout = (
            await student_client.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 2})
        ).json()
        res_id = checkout["reservation"]["id"]
        order_id = checkout["razorpay_order_id"]
        sig = compute_checkout_signature(order_id, f"pay_rej_{res_id}", "dev_razorpay_test_secret")
        assert (
            await student_client.post(
                "/payments/razorpay/verify",
                json={
                    "reservation_id": res_id,
                    "razorpay_order_id": order_id,
                    "razorpay_payment_id": f"pay_rej_{res_id}",
                    "razorpay_signature": sig,
                },
            )
        ).status_code == 200

        # Confirm portions decremented to 2
        deal_mid = (await student_client.get(f"/deals/{deal_id}")).json()
        assert deal_mid["portions_remaining"] == 2

        # Partner rejects -> portions_remaining restocked to 4 + refunded
        resp_reject = await partner_client.patch(
            f"/reservations/{res_id}/reject",
            json={"rejection_reason": "item_unavailable"},
        )
        assert resp_reject.status_code == 200
        assert resp_reject.json()["status"] == "rejected"
        assert resp_reject.json()["payment_status"] == "refunded"

        deal_after = (await student_client.get(f"/deals/{deal_id}")).json()
        assert deal_after["portions_remaining"] == 4


@pytest.mark.asyncio
async def test_surplus_publish_and_windows_endpoint():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as partner_client:
        async with app_db.AsyncSessionLocal() as session:
            rest = Restaurant(
                name="Malnad Kitchen Live",
                lat=13.9320,
                lng=75.5720,
                cuisine_type="South Indian",
                avg_prep_time_min=10,
                reliability_score=0.96,
                partner_passcode_hash=hash_secret("123456"),
            )
            session.add(rest)
            await session.flush()

            item = MenuItem(
                restaurant_id=rest.id,
                name="Neer Dosa Meal",
                base_price=100,
                category="Meals",
                is_vegetarian=True,
            )
            session.add(item)
            await session.commit()
            rest_id = rest.id
            item_id = item.id

        # Unauthenticated publish fails 401
        unauth = await partner_client.post(
            f"/restaurants/{rest_id}/surplus",
            json={"item_id": item_id, "quantity": 6, "window_minutes": 45, "discount_pct": 50},
        )
        assert unauth.status_code == 401

        assert (
            await partner_client.post(
                "/auth/partner/login", json={"restaurant_id": rest_id, "passcode": "123456"}
            )
        ).status_code == 200

        resp_pub = await partner_client.post(
            f"/restaurants/{rest_id}/surplus",
            json={"item_id": item_id, "quantity": 6, "window_minutes": 45, "discount_pct": 50},
        )
        assert resp_pub.status_code == 201
        deal = resp_pub.json()
        assert deal["portions_total"] == 6
        assert deal["portions_remaining"] == 6

        resp_win = await partner_client.get("/deals/windows")
        assert resp_win.status_code == 200
        assert "All" in resp_win.json()["categories"]
