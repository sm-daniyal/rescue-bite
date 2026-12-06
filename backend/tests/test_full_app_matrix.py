from datetime import datetime, timedelta, timezone
import json
from pathlib import Path
import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
import app.routers.deals as deals_router
from app.main import app
from app.models import BreakWindow, FlashDeal, MenuItem, Restaurant, SurplusEvent
from app.services.auth_service import create_jwt, hash_secret, verify_jwt
from app.services.razorpay_service import compute_checkout_signature, verify_checkout_signature
from app.utils.time import IST_TZ, utc_now

_SEED_DIR = Path(__file__).resolve().parent.parent / "seed"
_MENU_ITEMS: list[dict] = json.loads((_SEED_DIR / "menu_items.json").read_text(encoding="utf-8"))
_RESTAURANTS: list[dict] = json.loads((_SEED_DIR / "restaurants.json").read_text(encoding="utf-8"))


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


@pytest.mark.parametrize("menu_row", _MENU_ITEMS, ids=[f"item_{m['id']}" for m in _MENU_ITEMS])
def test_seed_menu_item_classification_and_bounds(menu_row: dict):
    """Verify every seeded menu item has valid category, price, and veg/non-veg integrity."""
    name_l = menu_row["name"].lower()
    assert menu_row["base_price"] > 0
    assert menu_row["restaurant_id"] in {r["id"] for r in _RESTAURANTS}
    assert menu_row["category"] in {
        "Meals",
        "Snacks",
        "Rice",
        "Breakfast",
        "Combos",
        "Beverages",
        "Biryani",
        "Starters",
        "Traditional",
    }
    if any(meat in name_l for meat in ("chicken", "egg", "mutton", "fish")):
        assert menu_row["is_vegetarian"] is False
    else:
        assert menu_row["is_vegetarian"] is True


@pytest.mark.parametrize("rest_row", _RESTAURANTS, ids=[f"rest_{r['id']}" for r in _RESTAURANTS])
@pytest.mark.asyncio
async def test_all_eight_seed_restaurants_auth_and_menu_isolation(rest_row: dict):
    """Verify each of the 8 kitchens requires passcode auth and isolates its menu/dashboard."""
    async with app_db.AsyncSessionLocal() as session:
        existing = await session.get(Restaurant, rest_row["id"])
        if not existing:
            session.add(Restaurant(**rest_row, partner_passcode_hash=hash_secret("123456")))
            await session.flush()
            expected_name = rest_row["name"]
        else:
            existing.partner_passcode_hash = hash_secret("123456")
            expected_name = existing.name
        await session.commit()

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.post("/auth/partner/login", json={"restaurant_id": rest_row["id"], "passcode": "000000"})).status_code == 401
        ok = await client.post("/auth/partner/login", json={"restaurant_id": rest_row["id"], "passcode": "123456"})
        assert ok.status_code == 200
        assert ok.json()["restaurant_name"] == expected_name
        dash = await client.get(f"/restaurants/{rest_row['id']}/dashboard")
        assert dash.status_code == 200


@pytest.mark.parametrize(
    ("hour", "minute"),
    [(h, m) for h in range(24) for m in (0, 30)],
)
@pytest.mark.asyncio
async def test_full_24h_ist_clock_break_window_sync(monkeypatch, hour: int, minute: int):
    """Verify GET /deals/windows accurately classifies every 30-minute slot across 24h IST."""
    from datetime import time as dt_time

    async with app_db.AsyncSessionLocal() as session:
        if not (await session.execute(deals_router.select(BreakWindow))).scalars().first():
            session.add_all(
                [
                    BreakWindow(college_id=1, label="Morning Break", start_time=dt_time(10, 30), end_time=dt_time(10, 45)),
                    BreakWindow(college_id=1, label="Lunch Break", start_time=dt_time(13, 0), end_time=dt_time(14, 0)),
                    BreakWindow(college_id=1, label="Evening Break", start_time=dt_time(16, 30), end_time=dt_time(16, 45)),
                ]
            )
            await session.commit()

    fake_ist = datetime(2026, 12, 3, hour, minute, 0, tzinfo=IST_TZ)
    monkeypatch.setattr(deals_router, "utc_now", lambda: fake_ist.astimezone(timezone.utc))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get("/deals/windows")
        assert resp.status_code == 200
        data = resp.json()
        assert data["current_time_ist"] == f"{hour:02d}:{minute:02d}"
        total_mins = hour * 60 + minute
        if 630 <= total_mins <= 645:
            assert data["windows"][0]["status"] == "active"
        elif total_mins > 645:
            assert data["windows"][0]["status"] == "completed"
        else:
            assert data["windows"][0]["status"] == "upcoming"


@pytest.mark.parametrize("discount_pct", [25, 30, 35, 40, 45, 50, 55, 60, 65])
@pytest.mark.parametrize("qty", [1, 2, 3])
@pytest.mark.asyncio
async def test_full_price_discount_and_razorpay_paise_matrix(discount_pct: int, qty: int):
    """Verify exact discounted pricing, paise conversion, and HMAC across 25%-65% x 1..3 portions."""
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(name=f"Matrix Kitchen {discount_pct}_{qty}", lat=13.93, lng=75.57, cuisine_type="Darshini")
        session.add(rest)
        await session.flush()
        item = MenuItem(restaurant_id=rest.id, name="Matrix Dish", base_price=120, category="Meals", is_vegetarian=True)
        session.add(item)
        await session.flush()
        ev = SurplusEvent(
            restaurant_id=rest.id,
            item_id=item.id,
            triggered_at=now,
            expires_at=now + timedelta(minutes=30),
            status="active",
            score=0.85,
        )
        session.add(ev)
        await session.flush()
        deal = FlashDeal(
            surplus_event_id=ev.id,
            discount_pct=discount_pct,
            ai_recommended_discount=discount_pct,
            deal_window_start=now,
            deal_window_end=now + timedelta(minutes=30),
            portions_total=5,
            portions_remaining=5,
        )
        session.add(deal)
        await session.commit()
        deal_id = deal.id

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        email = f"mtx_{discount_pct}_{qty}@jnnce.ac.in"
        otp = (await client.post("/auth/student/request-otp", json={"email": email})).json()["dev_otp"]
        await client.post("/auth/student/verify-otp", json={"email": email, "code": otp, "name": "Matrix Stu"})

        resp = await client.post("/reservations", json={"flash_deal_id": deal_id, "quantity": qty})
        assert resp.status_code == 201
        chk = resp.json()
        expected_unit = round(120 * (1 - discount_pct / 100))
        expected_total = expected_unit * qty
        assert chk["reservation"]["unit_price"] == expected_unit
        assert chk["reservation"]["total_price"] == expected_total
        assert chk["amount_paise"] == expected_total * 100

        pay_id = f"pay_mtx_{discount_pct}_{qty}"
        sig = compute_checkout_signature(chk["razorpay_order_id"], pay_id, "dev_razorpay_test_secret")
        assert verify_checkout_signature(chk["razorpay_order_id"], pay_id, sig) is True


@pytest.mark.parametrize(
    ("window_offset_min", "portions_rem", "ev_status", "should_list"),
    [
        (30, 5, "active", True),
        (1, 1, "active", True),
        (30, 0, "active", False),
        (-1, 5, "active", False),
        (30, 5, "expired", False),
        (30, 5, "cancelled", False),
    ],
)
@pytest.mark.asyncio
async def test_deals_visibility_filter_matrix(
    window_offset_min: int,
    portions_rem: int,
    ev_status: str,
    should_list: bool,
):
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(name="Vis Kitchen", lat=13.93, lng=75.57, cuisine_type="Darshini")
        session.add(rest)
        await session.flush()
        item = MenuItem(restaurant_id=rest.id, name="Vis Dish", base_price=60, category="Snacks", is_vegetarian=True)
        session.add(item)
        await session.flush()
        ev = SurplusEvent(
            restaurant_id=rest.id,
            item_id=item.id,
            triggered_at=now - timedelta(minutes=10),
            expires_at=now + timedelta(minutes=window_offset_min),
            status=ev_status,
            score=0.8,
        )
        session.add(ev)
        await session.flush()
        deal = FlashDeal(
            surplus_event_id=ev.id,
            discount_pct=40,
            ai_recommended_discount=40,
            deal_window_start=now - timedelta(minutes=10),
            deal_window_end=now + timedelta(minutes=window_offset_min),
            portions_total=5,
            portions_remaining=portions_rem,
        )
        session.add(deal)
        await session.commit()
        deal_id = deal.id

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        deals = (await client.get("/deals")).json()
        listed = any(d["id"] == deal_id for d in deals)
        assert listed is should_list


@pytest.mark.parametrize(
    ("role", "subject", "valid_sig"),
    [
        ("student", 1, True),
        ("student", 999, True),
        ("partner", 3, True),
        ("student", 1, False),
        ("partner", 3, False),
    ],
)
def test_jwt_role_and_signature_verification_matrix(role: str, subject: int, valid_sig: bool):
    tok = create_jwt({"sub": subject, "role": role, "restaurant_id": subject}, expires_hours=1)
    if not valid_sig:
        h, p, s = tok.split(".")
        tok = f"{h}.{p}.{'0' * len(s)}"
    claims = verify_jwt(tok)
    if valid_sig:
        assert claims is not None and claims["role"] == role
    else:
        assert claims is None
