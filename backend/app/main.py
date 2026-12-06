import asyncio
from contextlib import asynccontextmanager
from datetime import timedelta
from typing import AsyncGenerator

from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.middleware.cors import CORSMiddleware
from sqlalchemy import select, text
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import AsyncSessionLocal, create_all_tables, get_db
from app.models import FlashDeal, Restaurant, SurplusEvent
from app.routers import auth, deals, demo, payments, reservations, restaurants, sse, students, swiggy_mcp
from app.services.expiry_worker import run_periodic_expiry_loop
from app.utils.time import utc_now


async def _ensure_live_dev_deals() -> None:
    """Seed initial catalog if empty and keep demo deals active when all windows expired."""
    from seed.seed import seed_all

    async with AsyncSessionLocal() as session:
        any_rest = (await session.execute(select(Restaurant.id).limit(1))).scalar_one_or_none()
        if any_rest is None:
            await seed_all(session)
            return

        now = utc_now()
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
    stop_event = asyncio.Event()
    expiry_task = asyncio.create_task(run_periodic_expiry_loop(stop_event))
    try:
        yield
    finally:
        stop_event.set()
        expiry_task.cancel()
        try:
            await expiry_task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="RescueBite",
    description="Surplus campus food marketplace for students and local kitchens",
    version="0.2.0",
    lifespan=lifespan,
)

allowed_origins = [o.strip() for o in settings.allowed_origins.split(",") if o.strip()]

app.add_middleware(
    CORSMiddleware,
    allow_origins=allowed_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/")
async def health(db: AsyncSession = Depends(get_db)) -> dict[str, str]:
    try:
        await db.execute(text("SELECT 1"))
    except Exception as exc:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Database connectivity check failed",
        ) from exc
    return {"status": "ok", "env": settings.environment, "db": "ok"}


app.include_router(auth.router, prefix="/auth", tags=["auth"])
app.include_router(deals.router, prefix="/deals", tags=["deals"])
app.include_router(reservations.router, prefix="/reservations", tags=["reservations"])
app.include_router(payments.router, prefix="/payments", tags=["payments"])
app.include_router(restaurants.router, prefix="/restaurants", tags=["restaurants"])
app.include_router(students.router, prefix="/students", tags=["students"])
app.include_router(sse.router, prefix="/sse", tags=["sse"])
app.include_router(demo.router, prefix="/demo", tags=["demo"])
app.include_router(swiggy_mcp.router, prefix="/mcp", tags=["swiggy_mcp"])
