import asyncio
import logging

from sqlalchemy import select, update
from sqlalchemy.ext.asyncio import AsyncSession

import app.database as app_db
from app.models import FlashDeal, Reservation
from app.services.sse_dispatcher import dispatcher
from app.utils.time import ensure_utc, utc_now

logger = logging.getLogger(__name__)


async def sweep_expired_holds(db: AsyncSession) -> dict[str, int]:
    """
    Transition expired unpaid leases ('awaiting_payment' -> 'payment_expired') and
    expired uncollected reservations ('pending'/'confirmed' -> 'no_show'), restocking
    portions atomically when the parent FlashDeal window is still active.
    """
    now = utc_now()
    expired_leases = 0
    expired_noshows = 0

    # 1. Expired unpaid Razorpay leases
    lease_rows = (
        await db.execute(
            select(Reservation)
            .where(Reservation.status == "awaiting_payment")
            .order_by(Reservation.created_at.asc())
        )
    ).scalars().all()

    for res in lease_rows:
        if res.payment_expires_at and ensure_utc(res.payment_expires_at) <= now:
            res_upd = await db.execute(
                update(Reservation)
                .where(
                    Reservation.id == res.id,
                    Reservation.status == "awaiting_payment",
                )
                .values(status="payment_expired", payment_status="expired")
            )
            if res_upd.rowcount:
                expired_leases += 1
                deal = await db.get(FlashDeal, res.flash_deal_id)
                if deal and ensure_utc(deal.deal_window_end) > now:
                    await db.execute(
                        update(FlashDeal)
                        .where(FlashDeal.id == deal.id)
                        .values(portions_remaining=FlashDeal.portions_remaining + res.quantity)
                    )
                await dispatcher.notify_student(
                    res.student_id,
                    {
                        "type": "reservation_update",
                        "reservation": {
                            "id": res.id,
                            "flash_deal_id": res.flash_deal_id,
                            "student_id": res.student_id,
                            "quantity": res.quantity,
                            "status": "payment_expired",
                            "payment_method": res.payment_method,
                            "payment_status": "expired",
                            "created_at": ensure_utc(res.created_at).isoformat(),
                            "pickup_deadline": ensure_utc(res.pickup_deadline).isoformat(),
                        },
                    },
                )

    # 2. Expired pending/confirmed pickup holds -> no_show
    hold_rows = (
        await db.execute(
            select(Reservation)
            .where(Reservation.status.in_(["pending", "confirmed"]))
            .order_by(Reservation.created_at.asc())
        )
    ).scalars().all()

    for res in hold_rows:
        if ensure_utc(res.pickup_deadline) <= now:
            res_upd = await db.execute(
                update(Reservation)
                .where(
                    Reservation.id == res.id,
                    Reservation.status.in_(["pending", "confirmed"]),
                )
                .values(status="no_show")
            )
            if res_upd.rowcount:
                expired_noshows += 1
                deal = await db.get(FlashDeal, res.flash_deal_id)
                if deal and ensure_utc(deal.deal_window_end) > now:
                    await db.execute(
                        update(FlashDeal)
                        .where(FlashDeal.id == deal.id)
                        .values(portions_remaining=FlashDeal.portions_remaining + res.quantity)
                    )

    if expired_leases or expired_noshows:
        await db.commit()
        logger.info("Expiry sweep released %d payment leases, %d no-shows", expired_leases, expired_noshows)

    return {"expired_leases": expired_leases, "expired_noshows": expired_noshows}


async def run_periodic_expiry_loop(stop_event: asyncio.Event, interval_seconds: float = 30.0) -> None:
    """Single-worker background lifespan loop executing expiry sweeps."""
    while not stop_event.is_set():
        try:
            async with app_db.AsyncSessionLocal() as session:
                await sweep_expired_holds(session)
        except Exception as exc:
            logger.warning("Expiry sweep tick failed cleanly: %s", exc)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=interval_seconds)
        except asyncio.TimeoutError:
            pass
