from datetime import timedelta
import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.config import Settings, settings
from app.main import app
from app.models import FlashDeal, MenuItem, OtpChallenge, Restaurant, Student, SurplusEvent
from app.services.auth_service import hash_secret
from app.utils.time import utc_now


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


async def _seed_outlet_and_deal() -> tuple[int, int, int]:
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(
            name="Auth Guard Kitchen",
            lat=13.93,
            lng=75.57,
            cuisine_type="South Indian",
            partner_passcode_hash=hash_secret("246810"),
        )
        session.add(rest)
        await session.flush()

        item = MenuItem(
            restaurant_id=rest.id,
            name="Set Dosa Plate",
            base_price=50,
            category="Breakfast",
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
            portions_remaining=5,
        )
        session.add(deal)
        await session.commit()
        return rest.id, item.id, deal.id


@pytest.mark.parametrize(
    ("email", "expected_code"),
    [
        ("a@jnnce.ac.in", 200),
        ("STUDENT.One+1@campus.edu", 200),
        ("user_99@gmail.com", 200),
        ("me@sub.domain.org", 200),
        ("no-at-sign.com", 422),
        ("bad@", 422),
        ("@nodomain.com", 422),
        ("bad@nodot", 422),
        ("two@@at.com", 422),
        ("space in@email.com", 422),
    ],
)
@pytest.mark.asyncio
async def test_request_otp_email_validation(email: str, expected_code: int):
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/auth/student/request-otp", json={"email": email})
        assert resp.status_code == expected_code


@pytest.mark.asyncio
async def test_otp_rate_limit_and_attempt_lockout():
    transport = ASGITransport(app=app)
    email = "ratelimit@jnnce.ac.in"
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        for _ in range(5):
            r = await client.post("/auth/student/request-otp", json={"email": email})
            assert r.status_code == 200
        blocked = await client.post("/auth/student/request-otp", json={"email": email})
        assert blocked.status_code == 429

        # Wrong OTP attempts lock after 5 tries
        lock_email = "lock@jnnce.ac.in"
        r2 = await client.post("/auth/student/request-otp", json={"email": lock_email})
        assert r2.status_code == 200
        for _ in range(5):
            wrong = await client.post(
                "/auth/student/verify-otp",
                json={"email": lock_email, "code": "000000", "name": "Test User"},
            )
            assert wrong.status_code == 401
        locked = await client.post(
            "/auth/student/verify-otp",
            json={"email": lock_email, "code": r2.json()["dev_otp"], "name": "Test User"},
        )
        assert locked.status_code == 429


@pytest.mark.asyncio
async def test_otp_expired_and_consumed_rejection():
    transport = ASGITransport(app=app)
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        session.add(
            OtpChallenge(
                email="expired@jnnce.ac.in",
                code_hash=hash_secret("111111"),
                expires_at=now - timedelta(minutes=1),
                attempts=0,
                created_at=now - timedelta(minutes=11),
            )
        )
        await session.commit()

    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post(
            "/auth/student/verify-otp",
            json={"email": "expired@jnnce.ac.in", "code": "111111", "name": "Exp Student"},
        )
        assert resp.status_code == 401

        # Fresh code succeeds once, second reuse is rejected
        req = await client.post("/auth/student/request-otp", json={"email": "reuse@jnnce.ac.in"})
        code = req.json()["dev_otp"]
        ok = await client.post(
            "/auth/student/verify-otp",
            json={"email": "reuse@jnnce.ac.in", "code": code, "name": "Reuse User"},
        )
        assert ok.status_code == 200
        reused = await client.post(
            "/auth/student/verify-otp",
            json={"email": "reuse@jnnce.ac.in", "code": code, "name": "Reuse User"},
        )
        assert reused.status_code == 401


@pytest.mark.asyncio
async def test_student_email_upsert_prevents_name_overwrite():
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as c1, AsyncClient(
        transport=transport, base_url="http://test"
    ) as c2:
        otp1 = (await c1.post("/auth/student/request-otp", json={"email": "s1@jnnce.ac.in"})).json()["dev_otp"]
        s1 = (
            await c1.post(
                "/auth/student/verify-otp",
                json={"email": "s1@jnnce.ac.in", "code": otp1, "name": "Same Name", "department": "CSE"},
            )
        ).json()

        otp2 = (await c2.post("/auth/student/request-otp", json={"email": "s2@jnnce.ac.in"})).json()["dev_otp"]
        s2 = (
            await c2.post(
                "/auth/student/verify-otp",
                json={"email": "s2@jnnce.ac.in", "code": otp2, "name": "Same Name", "department": "ECE"},
            )
        ).json()
        assert s1["id"] != s2["id"]
        async with app_db.AsyncSessionLocal() as session:
            db_s1 = await session.get(Student, s1["id"])
            assert db_s1 is not None and db_s1.department == "CSE"


@pytest.mark.parametrize(
    ("passcode", "expected_status"),
    [
        ("246810", 200),
        ("123456", 401),
        ("0000", 401),
        ("9999999", 401),
    ],
)
@pytest.mark.asyncio
async def test_partner_login_passcode_matrix(passcode: str, expected_status: int):
    rest_id, _, _ = await _seed_outlet_and_deal()
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        resp = await client.post("/auth/partner/login", json={"restaurant_id": rest_id, "passcode": passcode})
        assert resp.status_code == expected_status


@pytest.mark.asyncio
async def test_cross_tenant_idor_and_unauthenticated_rejections():
    r1_id, item1_id, deal1_id = await _seed_outlet_and_deal()
    r2_id, _, _ = await _seed_outlet_and_deal()

    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as anon, AsyncClient(
        transport=transport, base_url="http://test"
    ) as partner2, AsyncClient(transport=transport, base_url="http://test") as student_c:
        # Unauthenticated requests fail 401
        assert (await anon.get("/auth/student/me")).status_code == 401
        assert (await anon.get("/auth/partner/me")).status_code == 401
        assert (await anon.get("/reservations/active")).status_code == 401
        assert (await anon.post("/reservations", json={"flash_deal_id": deal1_id, "quantity": 1})).status_code == 401
        assert (await anon.get(f"/restaurants/{r1_id}/dashboard")).status_code == 401
        assert (await anon.post(f"/restaurants/{r1_id}/surplus", json={"item_id": item1_id, "quantity": 2})).status_code == 401

        # Partner 2 cannot access Partner 1 dashboard or publish surplus
        assert (
            await partner2.post("/auth/partner/login", json={"restaurant_id": r2_id, "passcode": "246810"})
        ).status_code == 200
        assert (await partner2.get(f"/restaurants/{r1_id}/dashboard")).status_code == 403
        assert (
            await partner2.post(f"/restaurants/{r1_id}/surplus", json={"item_id": item1_id, "quantity": 2})
        ).status_code == 403

        # SSE auth checks
        assert (await anon.get("/sse/student")).status_code == 401
        assert (await anon.get("/sse/restaurant")).status_code == 401
        assert (await anon.get(f"/sse/restaurant/{r1_id}")).status_code == 401
        assert (await partner2.get(f"/sse/restaurant/{r1_id}")).status_code == 403

        otp = (await student_c.post("/auth/student/request-otp", json={"email": "sseguard@jnnce.ac.in"})).json()["dev_otp"]
        stu = (
            await student_c.post(
                "/auth/student/verify-otp",
                json={"email": "sseguard@jnnce.ac.in", "code": otp, "name": "SSE Guard"},
            )
        ).json()
        assert (await student_c.get(f"/sse/student/{stu['id'] + 999}")).status_code == 403


@pytest.mark.parametrize(
    ("endpoint", "method", "payload"),
    [
        ("/demo/scenarios", "GET", None),
        ("/demo/trigger-scenario/A", "POST", None),
        ("/students/session", "POST", {"name": "Prod Spoof", "department": "CSE", "is_vegetarian": False}),
    ],
)
@pytest.mark.asyncio
async def test_production_mode_blocks_dev_only_routes(monkeypatch, endpoint: str, method: str, payload: dict | None):
    monkeypatch.setattr(settings, "environment", "production")
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://test") as client:
        if method == "GET":
            resp = await client.get(endpoint)
        else:
            resp = await client.post(endpoint, json=payload)
        assert resp.status_code == 403


def test_settings_defaults_fail_closed_in_production(monkeypatch):
    monkeypatch.delenv("ENVIRONMENT", raising=False)
    fresh = Settings(_env_file=None)
    assert fresh.environment == "production"
    assert fresh.campus_radius_km == 5.0
    assert fresh.reservation_hold_minutes == 15
    assert fresh.payment_lease_minutes == 5
