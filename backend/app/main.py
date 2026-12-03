from contextlib import asynccontextmanager
from datetime import datetime, timedelta
from typing import AsyncGenerator

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select

from app.config import settings
from app.database import AsyncSessionLocal, create_all_tables
from app.models import FlashDeal, Restaurant, SurplusEvent
from app.routers import deals, demo, reservations, restaurants, sse, students


async def _ensure_live_dev_deals() -> None:
    """Seed initial catalog if empty and keep demo deals active when all windows expired."""
    from seed.seed import seed_all

    async with AsyncSessionLocal() as session:
        any_rest = (await session.execute(select(Restaurant.id).limit(1))).scalar_one_or_none()
        if any_rest is None:
            await seed_all(session)
            return

        now = datetime.now()
        active_deal = (
            await session.execute(
                select(FlashDeal.id)
                .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
                .where(
                    SurplusEvent.status == "active",
                    FlashDeal.deal_window_end > now,
                )
                .limit(1)
            )
        ).scalar_one_or_none()

        if active_deal is None:
            # Refresh existing seeded deals into an active 45-min window for immediate testing
            deals_res = await session.execute(
                select(FlashDeal)
                .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
                .where(SurplusEvent.status == "active")
                .limit(6)
            )
            stale_deals = deals_res.scalars().all()
            for idx, d in enumerate(stale_deals):
                window_end = now + timedelta(minutes=45 + idx * 5)
                d.deal_window_start = now
                d.deal_window_end = window_end
                ev = await session.get(SurplusEvent, d.surplus_event_id)
                if ev:
                    ev.triggered_at = now
                    ev.expires_at = window_end
            if stale_deals:
                await session.commit()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    if settings.environment == "development":
        await create_all_tables()
        await _ensure_live_dev_deals()
    yield


app = FastAPI(
    title="RescueBite",
    description="Surplus campus food marketplace for students and local kitchens",
    version="0.2.0",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
async def health() -> dict[str, str]:
    return {"status": "ok", "env": settings.environment}


app.include_router(deals.router, prefix="/deals", tags=["deals"])
app.include_router(reservations.router, prefix="/reservations", tags=["reservations"])
app.include_router(restaurants.router, prefix="/restaurants", tags=["restaurants"])
app.include_router(students.router, prefix="/students", tags=["students"])
app.include_router(sse.router, prefix="/sse", tags=["sse"])
app.include_router(demo.router, prefix="/demo", tags=["demo"])
