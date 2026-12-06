import asyncio
from datetime import timedelta
import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
from app.main import app
from app.models import FlashDeal, MenuItem, Reservation, Restaurant, SurplusEvent
from app.services.expiry_worker import sweep_expired_holds
from app.utils.time import utc_now


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


async def _create_deal(portions: int = 3, window_minutes: int = 45, active: bool = True) -> tuple[int, int]:
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(name="Race Kitchen", lat=13.93, lng=75.57, cuisine_type="Darshini")
        session.add(rest)
        await session.flush()

        item = MenuItem(
            restaurant_id=rest.id,
            name="Bisi Bele Bath",
            base_price=60,
            category="Rice",
            is_vegetarian=True,
        )
        session.add(item)
        await session.flush()

        ev = SurplusEvent(
            restaurant_id=rest.id,
            item_id=item.id,
            triggered_at=now - timedelta(minutes=5),
            expires_at=now + timedelta(minutes=window_minutes),
            status="active" if active else "expired",
            score=0.88,
        )
        session.add(ev)
        await session.flush()

        deal = FlashDeal(
            surplus_event_id=ev.id,
            discount_pct=40,
            ai_recommended_discount=40,
            deal_window_start=now - timedelta(minutes=5),
            deal_window_end=now + timedelta(minutes=window_minutes),
            portions_total=portions,
            portions_remaining=portions,
        )
        session.add(deal)
        await session.commit()
        return rest.id, deal.id


async def _auth_student(email: str, name: str) -> AsyncClient:
    client = AsyncClient(transport=ASGITransport(app=app), base_url="http://test")
    otp = (await client.post("/auth/student/request-otp", json={"email": email})).json()["dev_otp"]
    resp = await client.post(
        "/auth/student/verify-otp",
        json={"email": email, "code": otp, "name": name, "department": "CSE"},
    )
    assert resp.status_code == 200
    return client


@pytest.mark.parametrize(
    ("portions", "buyers"),
    [
        (1, 6),
        (1, 15),
        (2, 10),
        (3, 12),
    ],
)
@pytest.mark.asyncio
async def test_concurrent_reservations_never_oversell(portions: int, buyers: int):
    _, deal_id = await _create_deal(portions=portions)
    clients = [await _auth_student(f"race_{portions}_{i}@jnnce.ac.in", f"Buyer {i}") for i in range(buyers)]
    try:
        responses = await asyncio.gather(
            *[c.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 1}) for c in clients]
        )
        created = [r for r in responses if r.status_code == 201]
        conflicts = [r for r in responses if r.status_code == 409]
        assert len(created) == portions
        assert len(conflicts) == buyers - portions

        async with app_db.AsyncSessionLocal() as session:
            deal = await session.get(FlashDeal, deal_id)
            assert deal is not None and deal.portions_remaining == 0

        # Exhausted deal disappears from GET /deals
        active_deals = (await clients[0].get("/deals")).json()
        assert all(d["id"] != deal_id for d in active_deals)
    finally:
        await asyncio.gather(*[c.aclose() for c in clients])


@pytest.mark.parametrize(
    ("qty", "window_min", "active", "expected_status"),
    [
        (0, 45, True, 422),
        (4, 45, True, 422),
        (1, 45, True, 201),
        (2, 45, True, 201),
        (3, 45, True, 201),
        (1, -5, True, 400),
        (1, 45, False, 400),
    ],
)
@pytest.mark.asyncio
async def test_reservation_quantity_and_window_bounds(
    qty: int,
    window_min: int,
    active: bool,
    expected_status: int,
):
    _, deal_id = await _create_deal(portions=5, window_minutes=window_min, active=active)
    c = await _auth_student(f"qty_{qty}_{window_min}_{active}@jnnce.ac.in", "Bounds Buyer")
    try:
        resp = await c.post("/reservations", json={"flash_deal_id": deal_id, "quantity": qty})
        assert resp.status_code == expected_status
    finally:
        await c.aclose()


@pytest.mark.parametrize(
    ("status", "lease_expired", "pickup_expired", "deal_still_open", "expected_status", "expected_restock"),
    [
        ("awaiting_payment", True, False, True, "payment_expired", 2),
        ("awaiting_payment", True, False, False, "payment_expired", 0),
        ("awaiting_payment", False, False, True, "awaiting_payment", 0),
        ("pending", False, True, True, "no_show", 2),
        ("confirmed", False, True, True, "no_show", 2),
        ("confirmed", False, True, False, "no_show", 0),
        ("confirmed", False, False, True, "confirmed", 0),
    ],
)
@pytest.mark.asyncio
async def test_expiry_sweep_lease_and_noshow_restock_matrix(
    status: str,
    lease_expired: bool,
    pickup_expired: bool,
    deal_still_open: bool,
    expected_status: str,
    expected_restock: int,
):
    _, deal_id = await _create_deal(
        portions=3,
        window_minutes=30 if deal_still_open else -1,
        active=True,
    )
    c = await _auth_student(
        f"exp_{status}_{lease_expired}_{pickup_expired}_{deal_still_open}@jnnce.ac.in",
        "Expiry Tester",
    )
    try:
        stu_id = (await c.get("/auth/student/me")).json()["id"]
        now = utc_now()
        async with app_db.AsyncSessionLocal() as session:
            deal = await session.get(FlashDeal, deal_id)
            assert deal is not None
            deal.portions_remaining = 3
            res = Reservation(
                flash_deal_id=deal_id,
                student_id=stu_id,
                quantity=2,
                status=status,
                payment_method="razorpay_upi",
                payment_status="paid" if status != "awaiting_payment" else "pending",
                pickup_code="4321" if status != "awaiting_payment" else None,
                payment_expires_at=(
                    now - timedelta(minutes=1) if lease_expired else now + timedelta(minutes=4)
                ),
                created_at=now - timedelta(minutes=20),
                pickup_deadline=(
                    now - timedelta(minutes=1) if pickup_expired else now + timedelta(minutes=10)
                ),
            )
            session.add(res)
            await session.commit()
            res_id = res.id

            await sweep_expired_holds(session)

            refreshed_res = await session.get(Reservation, res_id)
            refreshed_deal = await session.get(FlashDeal, deal_id)
            assert refreshed_res is not None and refreshed_res.status == expected_status
            assert refreshed_deal is not None and refreshed_deal.portions_remaining == 3 + expected_restock
    finally:
        await c.aclose()


@pytest.mark.asyncio
async def test_demo_trigger_preserves_deals_with_active_holds():
    from seed.seed import main as seed_main

    await seed_main()
    c = await _auth_student("demo_preserve@jnnce.ac.in", "Preserve Tester")
    try:
        r1 = await c.post("/demo/trigger-scenario/A")
        assert r1.status_code == 200
        deal_a_id = r1.json()["deal_id"]

        # Place hold on Scenario A deal
        r_hold = await c.post("/reservations", json={"flash_deal_id": deal_a_id, "quantity": 1})
        assert r_hold.status_code == 201

        # Triggering Scenario A again must NOT overwrite the active-hold FlashDeal in place
        r2 = await c.post("/demo/trigger-scenario/A")
        assert r2.status_code == 200
        assert r2.json()["deal_id"] != deal_a_id
    finally:
        await c.aclose()
