from datetime import datetime, time, timezone
import json
from pathlib import Path
import pytest
from httpx import ASGITransport, AsyncClient

import app.database as app_db
import app.routers.deals as deals_router
import app.services.gemini_client as gemini_client
from app.main import app
from app.models import BreakWindow, MenuItem, Restaurant
from app.services.sse_dispatcher import SSEDispatcher
from app.utils.time import IST_TZ, ensure_utc


@pytest.fixture(autouse=True)
async def setup_db():
    await app_db.create_all_tables()


async def _ensure_windows_and_menu() -> None:
    async with app_db.AsyncSessionLocal() as session:
        existing_bw = (await session.execute(deals_router.select(BreakWindow))).scalars().all()
        if not existing_bw:
            session.add_all(
                [
                    BreakWindow(college_id=1, label="Morning Break", start_time=time(10, 30), end_time=time(10, 45)),
                    BreakWindow(college_id=1, label="Lunch Break", start_time=time(13, 0), end_time=time(14, 0)),
                    BreakWindow(college_id=1, label="Evening Break", start_time=time(16, 30), end_time=time(16, 45)),
                ]
            )
        existing_cats = set((await session.execute(deals_router.select(MenuItem.category))).scalars().all())
        needed = [
            ("Breakfast", True),
            ("Meals", True),
            ("Biryani", False),
            ("Snacks", True),
            ("Combos", True),
            ("Rice", True),
            ("Beverages", True),
            ("Starters", False),
            ("Traditional", True),
        ]
        missing = [(idx, cat, veg) for idx, (cat, veg) in enumerate(needed) if cat not in existing_cats]
        if missing:
            rest = Restaurant(name="Clock Test Kitchen", lat=13.93, lng=75.57, cuisine_type="Darshini")
            session.add(rest)
            await session.flush()
            for idx, cat, veg in missing:
                session.add(
                    MenuItem(
                        restaurant_id=rest.id,
                        name=f"Dish {idx} ({cat})",
                        base_price=50 + idx * 10,
                        category=cat,
                        is_vegetarian=veg,
                    )
                )
        if not existing_bw or missing:
            await session.commit()


@pytest.mark.parametrize(
    ("ist_hour", "ist_min", "expected_statuses", "expected_active"),
    [
        (8, 0, ["upcoming", "upcoming", "upcoming"], None),
        (10, 35, ["active", "upcoming", "upcoming"], "Morning Break (10:30 to 10:45)"),
        (11, 30, ["completed", "upcoming", "upcoming"], None),
        (13, 15, ["completed", "active", "upcoming"], "Lunch Break (13:00 to 14:00)"),
        (14, 0, ["completed", "active", "upcoming"], "Lunch Break (13:00 to 14:00)"),
        (15, 0, ["completed", "completed", "upcoming"], None),
        (16, 35, ["completed", "completed", "active"], "Evening Break (16:30 to 16:45)"),
        (19, 7, ["completed", "completed", "completed"], None),
        (23, 45, ["completed", "completed", "completed"], None),
    ],
)
@pytest.mark.asyncio
async def test_break_windows_follow_live_ist_clock(
    monkeypatch,
    ist_hour: int,
    ist_min: int,
    expected_statuses: list[str],
    expected_active: str | None,
):
    await _ensure_windows_and_menu()
    fake_ist = datetime(2026, 12, 3, ist_hour, ist_min, 0, tzinfo=IST_TZ)
    monkeypatch.setattr(deals_router, "utc_now", lambda: fake_ist.astimezone(timezone.utc))

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        resp = await client.get("/deals/windows")
        assert resp.status_code == 200
        data = resp.json()
        assert data["current_time_ist"] == f"{ist_hour:02d}:{ist_min:02d}"
        assert data["active_window_label"] == expected_active
        assert [w["status"] for w in data["windows"][:3]] == expected_statuses
        for cat in ("All", "Breakfast", "Meals", "Biryani", "Snacks", "Combos", "Rice", "Beverages", "Starters", "Traditional"):
            assert cat in data["categories"]


def test_seed_menu_items_veg_classification_and_idli_integrity():
    seed_path = Path(__file__).resolve().parent.parent / "seed" / "menu_items.json"
    items = json.loads(seed_path.read_text(encoding="utf-8"))
    assert len(items) == 32
    idli_items = [i for i in items if "idli" in i["name"].lower()]
    assert len(idli_items) >= 1
    assert all(i["is_vegetarian"] is True for i in idli_items)
    for item in items:
        lower = item["name"].lower()
        if "chicken" in lower or "egg" in lower:
            assert item["is_vegetarian"] is False
        elif any(v in lower for v in ("dosa", "idli", "poori", "coffee", "tea", "curd", "paneer", "veg ")):
            assert item["is_vegetarian"] is True


@pytest.mark.parametrize(
    "raw_dt",
    [
        datetime(2026, 12, 3, 12, 0, 0),
        datetime(2026, 12, 3, 12, 0, 0, tzinfo=timezone.utc),
        datetime(2026, 12, 3, 17, 30, 0, tzinfo=IST_TZ),
    ],
)
def test_ensure_utc_normalizes_naive_and_aware_timestamps(raw_dt: datetime):
    normalized = ensure_utc(raw_dt)
    assert normalized.tzinfo == timezone.utc
    assert normalized.hour == 12


@pytest.mark.asyncio
async def test_async_gemini_timeout_falls_back_cleanly(monkeypatch):
    def slow_call(*_args, **_kwargs):
        import time as py_time

        py_time.sleep(0.25)
        return {"discount_pct": 55, "reasoning": "Slow AI"}

    monkeypatch.setattr(gemini_client, "recommend_discount_for_event", slow_call)
    res = await gemini_client.recommend_discount_for_event_async(
        "Test Rest",
        "South Indian",
        "Dosa",
        60,
        5,
        30,
        timeout_seconds=0.05,
    )
    assert res["discount_pct"] == 40
    assert "unavailable" in res["reasoning"].lower()


@pytest.mark.asyncio
async def test_sse_dispatcher_evicts_saturated_queue():
    disp = SSEDispatcher()
    q = disp.register_student(999)
    for idx in range(50):
        q.put_nowait({"type": "ping", "idx": idx})

    # 51st message saturates queue -> evicts and enqueues None close sentinel
    await disp.notify_student(999, {"type": "new_deal", "idx": 51})
    items = []
    while not q.empty():
        items.append(q.get_nowait())
    assert items[-1] is None
    assert 999 not in disp._students
