from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import func, select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.models import BreakWindow, FlashDeal, MenuItem, Reservation, Restaurant, SurplusEvent
from app.schemas import (
    BreakScheduleOut,
    BreakWindowStatusOut,
    FlashDealDetail,
    FlashDealOut,
    MenuItemOut,
    RestaurantOut,
)
from app.services.expiry_worker import sweep_expired_holds
from app.utils.time import IST_TZ, ensure_utc, utc_now

router = APIRouter()


def _format_deal_out(d: FlashDeal) -> FlashDealOut:
    restaurant_out = None
    item_out = None
    if d.surplus_event:
        if d.surplus_event.restaurant:
            restaurant_out = RestaurantOut.model_validate(d.surplus_event.restaurant)
        if d.surplus_event.item:
            item_out = MenuItemOut.model_validate(d.surplus_event.item)

    return FlashDealOut(
        id=d.id,
        surplus_event_id=d.surplus_event_id,
        discount_pct=d.discount_pct,
        ai_recommended_discount=d.ai_recommended_discount,
        gemini_reasoning_snippet=d.gemini_reasoning_snippet,
        deal_window_start=ensure_utc(d.deal_window_start),
        deal_window_end=ensure_utc(d.deal_window_end),
        portions_total=d.portions_total,
        portions_remaining=d.portions_remaining,
        restaurant=restaurant_out,
        item=item_out,
    )


@router.get("", response_model=List[FlashDealOut])
@router.get("/", response_model=List[FlashDealOut], include_in_schema=False)
async def list_active_deals(db: AsyncSession = Depends(get_db)) -> List[FlashDealOut]:
    """Returns all currently active flash deals with available portions, sorted by urgency."""
    await sweep_expired_holds(db)
    now = utc_now()
    stmt = (
        select(FlashDeal)
        .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
        .where(
            SurplusEvent.status == "active",
            FlashDeal.deal_window_end > now,
            FlashDeal.portions_remaining > 0,
        )
        .options(
            selectinload(FlashDeal.surplus_event).selectinload(SurplusEvent.restaurant),
            selectinload(FlashDeal.surplus_event).selectinload(SurplusEvent.item),
        )
        .order_by(FlashDeal.deal_window_end.asc())
    )
    res = await db.execute(stmt)
    deals = res.scalars().all()
    return [_format_deal_out(d) for d in deals]


@router.get("/windows", response_model=BreakScheduleOut)
async def get_break_windows_schedule(db: AsyncSession = Depends(get_db)) -> BreakScheduleOut:
    """Return live IST-clock break windows, distinct food categories, and impact counts."""
    now_utc = utc_now()
    now_ist = now_utc.astimezone(IST_TZ)
    now_t = now_ist.time()

    bw_rows = (
        await db.execute(
            select(BreakWindow)
            .where(BreakWindow.college_id == 1)
            .order_by(BreakWindow.start_time.asc())
        )
    ).scalars().all()

    avg_disc_raw = (
        await db.execute(
            select(func.avg(FlashDeal.discount_pct))
            .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
            .where(SurplusEvent.status == "active", FlashDeal.deal_window_end > now_utc)
        )
    ).scalar_one_or_none()
    live_avg = int(round(avg_disc_raw)) if avg_disc_raw else 42

    windows_out: list[BreakWindowStatusOut] = []
    active_label: str | None = None
    next_label: str | None = None

    for w in bw_rows:
        if w.start_time <= now_t <= w.end_time:
            w_status = "active"
            w_label = "Active Now"
            is_curr = True
            active_label = f"{w.label} ({w.start_time.strftime('%H:%M')} to {w.end_time.strftime('%H:%M')})"
        elif now_t > w.end_time:
            w_status = "completed"
            w_label = "Completed"
            is_curr = False
        else:
            w_status = "upcoming"
            w_label = "Scheduled"
            is_curr = False
            if next_label is None:
                next_label = f"{w.label} ({w.start_time.strftime('%H:%M')})"

        windows_out.append(
            BreakWindowStatusOut(
                id=w.id,
                label=w.label,
                start_time=w.start_time.strftime("%H:%M"),
                end_time=w.end_time.strftime("%H:%M"),
                status=w_status,
                status_label=w_label,
                is_current=is_curr,
                avg_discount_pct=live_avg,
            )
        )

    cat_rows = (
        await db.execute(select(MenuItem.category).distinct().order_by(MenuItem.category.asc()))
    ).scalars().all()
    categories = ["All", *[c for c in cat_rows if c]]

    meals_sum = (
        await db.execute(
            select(func.coalesce(func.sum(Reservation.quantity), 0)).where(
                Reservation.status == "completed"
            )
        )
    ).scalar_one()
    rest_count = (await db.execute(select(func.count(Restaurant.id)))).scalar_one()

    return BreakScheduleOut(
        current_time_ist=now_ist.strftime("%H:%M"),
        active_window_label=active_label,
        next_window_label=next_label,
        windows=windows_out,
        categories=categories,
        completed_meals_count=int(meals_sum or 0),
        restaurants_count=int(rest_count or 0),
    )


@router.get("/{id}", response_model=FlashDealDetail)
async def get_deal_detail(id: int, db: AsyncSession = Depends(get_db)) -> FlashDealDetail:
    """Returns full details for a flash deal, including AI discount reasoning and surplus score."""
    stmt = (
        select(FlashDeal)
        .where(FlashDeal.id == id)
        .options(
            selectinload(FlashDeal.surplus_event).selectinload(SurplusEvent.restaurant),
            selectinload(FlashDeal.surplus_event).selectinload(SurplusEvent.item),
        )
    )
    res = await db.execute(stmt)
    deal = res.scalar_one_or_none()
    if not deal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Flash deal not found")

    base_out = _format_deal_out(deal)
    score = deal.surplus_event.score if deal.surplus_event else 0.0

    return FlashDealDetail(
        **base_out.model_dump(),
        score=score,
    )
