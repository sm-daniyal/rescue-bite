"""
Concurrent reservation oversell & latency benchmark (Stage B verification gate).

Protocol:
  - Target: flash_deal with portions_remaining = 1
  - Concurrent buyers: n = 60 (>= 50) launched via asyncio.gather
  - Assert: strictly 1 HTTP 201 Created, 59 HTTP 409 Conflict, 0 oversells (portions_remaining == 0)
  - Report: sample size n, P50 ms, P99 ms
"""
import asyncio
from datetime import timedelta
import statistics
import time

from httpx import ASGITransport, AsyncClient

import tests.conftest  # noqa: F401 — isolate DB
import app.database as app_db
from app.main import app
from app.models import FlashDeal, MenuItem, Restaurant, SurplusEvent
from app.utils.time import utc_now


async def run_benchmark(n: int = 60) -> None:
    await app_db.create_all_tables()
    now = utc_now()
    async with app_db.AsyncSessionLocal() as session:
        rest = Restaurant(name="Bench Kitchen", lat=13.93, lng=75.57, cuisine_type="Darshini")
        session.add(rest)
        await session.flush()
        item = MenuItem(restaurant_id=rest.id, name="Bench Meal", base_price=100, category="Meals", is_vegetarian=True)
        session.add(item)
        await session.flush()
        ev = SurplusEvent(
            restaurant_id=rest.id,
            item_id=item.id,
            triggered_at=now,
            expires_at=now + timedelta(minutes=30),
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
            deal_window_end=now + timedelta(minutes=30),
            portions_total=1,
            portions_remaining=1,
        )
        session.add(deal)
        await session.commit()
        deal_id = deal.id

    transport = ASGITransport(app=app)
    clients = [AsyncClient(transport=transport, base_url="http://test") for _ in range(n)]
    for i, c in enumerate(clients):
        email = f"bench_{i}@jnnce.ac.in"
        otp = (await c.post("/auth/student/request-otp", json={"email": email})).json()["dev_otp"]
        await c.post("/auth/student/verify-otp", json={"email": email, "code": otp, "name": f"Bench {i}"})

    async def timed_claim(c: AsyncClient):
        t0 = time.perf_counter()
        resp = await c.post("/reservations", json={"flash_deal_id": deal_id, "quantity": 1})
        dt_ms = (time.perf_counter() - t0) * 1000.0
        return resp.status_code, dt_ms

    results = await asyncio.gather(*[timed_claim(c) for c in clients])
    await asyncio.gather(*[c.aclose() for c in clients])

    statuses = [s for s, _ in results]
    latencies = sorted(ms for _, ms in results)
    p50 = statistics.median(latencies)
    p99 = latencies[min(len(latencies) - 1, int(round(0.99 * (len(latencies) - 1))))]

    created_count = statuses.count(201)
    conflict_count = statuses.count(409)
    async with app_db.AsyncSessionLocal() as session:
        deal_row = await session.get(FlashDeal, deal_id)
        remaining = deal_row.portions_remaining if deal_row else -1

    print(
        f"BENCHMARK n={n}: created={created_count}, conflicts={conflict_count}, "
        f"portions_remaining={remaining}, P50={p50:.2f}ms, P99={p99:.2f}ms"
    )
    assert created_count == 1
    assert conflict_count == n - 1
    assert remaining == 0


if __name__ == "__main__":
    asyncio.run(run_benchmark())
