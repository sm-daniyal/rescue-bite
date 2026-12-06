from datetime import timedelta
from typing import List

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.database import get_db
from app.models import (
    FlashDeal,
    InventorySnapshot,
    MenuItem,
    Reservation,
    Restaurant,
    SurplusEvent,
)
from app.routers.auth import get_current_partner
from app.routers.reservations import format_partner_reservation_out
from app.schemas import (
    DashboardOut,
    FlashDealOut,
    MenuItemOut,
    RestaurantOut,
    SurplusPublishIn,
)
from app.services.expiry_worker import sweep_expired_holds
from app.services.gemini_client import recommend_discount_for_event_async
from app.services.sse_dispatcher import dispatcher
from app.utils.time import ensure_utc, utc_now

router = APIRouter()


def _reservation_load_options() -> tuple:
    return (
        selectinload(Reservation.student),
        selectinload(Reservation.flash_deal)
        .selectinload(FlashDeal.surplus_event)
        .selectinload(SurplusEvent.item),
        selectinload(Reservation.flash_deal)
        .selectinload(FlashDeal.surplus_event)
        .selectinload(SurplusEvent.restaurant),
    )


@router.get("", response_model=List[RestaurantOut])
@router.get("/", response_model=List[RestaurantOut], include_in_schema=False)
async def list_restaurants(db: AsyncSession = Depends(get_db)) -> List[RestaurantOut]:
    """Returns all registered partner restaurants."""
    res = await db.execute(select(Restaurant).order_by(Restaurant.id.asc()))
    return [RestaurantOut.model_validate(r) for r in res.scalars().all()]


@router.get("/{id}/menu", response_model=List[MenuItemOut])
async def get_restaurant_menu(id: int, db: AsyncSession = Depends(get_db)) -> List[MenuItemOut]:
    """Returns the menu items belonging to a partner restaurant."""
    restaurant = await db.get(Restaurant, id)
    if not restaurant:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Restaurant not found")

    res = await db.execute(
        select(MenuItem).where(MenuItem.restaurant_id == id).order_by(MenuItem.name.asc())
    )
    return [MenuItemOut.model_validate(m) for m in res.scalars().all()]


@router.post("/{id}/surplus", response_model=FlashDealOut, status_code=status.HTTP_201_CREATED)
async def publish_surplus_deal(
    id: int,
    payload: SurplusPublishIn,
    partner: Restaurant = Depends(get_current_partner),
    db: AsyncSession = Depends(get_db),
) -> FlashDealOut:
    """
    Allows an authenticated partner kitchen to publish live surplus inventory from /partner.
    Uses non-blocking Gemini Flash pricing (with deterministic fallback), persists portions,
    and broadcasts new_deal over SSE to students.
    """
    if partner.id != id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot publish surplus deals for another kitchen outlet",
        )
    restaurant = partner

    item = await db.get(MenuItem, payload.item_id)
    if not item or item.restaurant_id != id:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Menu item not found for this restaurant",
        )

    now = utc_now()
    expires_at = now + timedelta(minutes=payload.window_minutes)

    snap = InventorySnapshot(
        restaurant_id=id,
        item_id=item.id,
        timestamp=now,
        quantity_available=payload.quantity,
        avg_daily_sold=max(float(payload.quantity) * 0.5, 5.0),
        confidence_score=0.95,
    )
    db.add(snap)
    await db.flush()

    ai_reco = await recommend_discount_for_event_async(
        restaurant_name=restaurant.name,
        cuisine=restaurant.cuisine_type,
        item_name=item.name,
        base_price=item.base_price,
        quantity=payload.quantity,
        window_minutes=payload.window_minutes,
    )
    ai_discount = int(ai_reco.get("discount_pct", 40))
    discount_pct = payload.discount_pct if payload.discount_pct is not None else ai_discount
    reasoning = str(ai_reco.get("reasoning", "Live kitchen surplus clearance pricing."))

    event = SurplusEvent(
        restaurant_id=id,
        item_id=item.id,
        triggered_at=now,
        expires_at=expires_at,
        status="active",
        score=0.92,
    )
    db.add(event)
    await db.flush()

    deal = FlashDeal(
        surplus_event_id=event.id,
        discount_pct=discount_pct,
        ai_recommended_discount=ai_discount,
        gemini_reasoning_snippet=reasoning,
        deal_window_start=now,
        deal_window_end=expires_at,
        portions_total=payload.quantity,
        portions_remaining=payload.quantity,
    )
    db.add(deal)
    await db.commit()
    await db.refresh(deal)

    deal_out = FlashDealOut(
        id=deal.id,
        surplus_event_id=deal.surplus_event_id,
        discount_pct=deal.discount_pct,
        ai_recommended_discount=deal.ai_recommended_discount,
        gemini_reasoning_snippet=deal.gemini_reasoning_snippet,
        deal_window_start=ensure_utc(deal.deal_window_start),
        deal_window_end=ensure_utc(deal.deal_window_end),
        portions_total=deal.portions_total,
        portions_remaining=deal.portions_remaining,
        restaurant=RestaurantOut.model_validate(restaurant),
        item=MenuItemOut.model_validate(item),
    )

    await dispatcher.fan_out_to_students({
        "type": "new_deal",
        "deal": deal_out.model_dump(mode="json"),
    })

    return deal_out


@router.get("/{id}/dashboard", response_model=DashboardOut)
async def get_restaurant_dashboard(
    id: int,
    partner: Restaurant = Depends(get_current_partner),
    db: AsyncSession = Depends(get_db),
) -> DashboardOut:
    """Returns the one-screen operational dashboard for an authenticated restaurant partner."""
    if partner.id != id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot access another kitchen's dashboard",
        )

    await sweep_expired_holds(db)
    now = utc_now()
    restaurant = partner

    stmt_deals = (
        select(FlashDeal)
        .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
        .where(
            SurplusEvent.restaurant_id == id,
            SurplusEvent.status == "active",
            FlashDeal.deal_window_end > now,
        )
        .options(
            selectinload(FlashDeal.surplus_event).selectinload(SurplusEvent.item),
        )
        .order_by(FlashDeal.deal_window_end.asc())
    )
    res_deals = await db.execute(stmt_deals)
    deals = res_deals.scalars().all()

    active_deals_out = []
    rest_out = RestaurantOut.model_validate(restaurant)

    for d in deals:
        item_out = None
        if d.surplus_event and d.surplus_event.item:
            item_out = MenuItemOut.model_validate(d.surplus_event.item)
        active_deals_out.append(
            FlashDealOut(
                id=d.id,
                surplus_event_id=d.surplus_event_id,
                discount_pct=d.discount_pct,
                ai_recommended_discount=d.ai_recommended_discount,
                gemini_reasoning_snippet=d.gemini_reasoning_snippet,
                deal_window_start=ensure_utc(d.deal_window_start),
                deal_window_end=ensure_utc(d.deal_window_end),
                portions_total=d.portions_total,
                portions_remaining=d.portions_remaining,
                restaurant=rest_out,
                item=item_out,
            )
        )

    stmt_pending = (
        select(Reservation)
        .join(FlashDeal, Reservation.flash_deal_id == FlashDeal.id)
        .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
        .where(
            SurplusEvent.restaurant_id == id,
            Reservation.status == "pending",
        )
        .options(*_reservation_load_options())
        .order_by(Reservation.created_at.desc())
    )
    res_pending = await db.execute(stmt_pending)
    pending_reservations = [
        format_partner_reservation_out(r) for r in res_pending.scalars().all()
    ]

    stmt_confirmed = (
        select(Reservation)
        .join(FlashDeal, Reservation.flash_deal_id == FlashDeal.id)
        .join(SurplusEvent, FlashDeal.surplus_event_id == SurplusEvent.id)
        .where(
            SurplusEvent.restaurant_id == id,
            Reservation.status == "confirmed",
        )
        .options(*_reservation_load_options())
        .order_by(Reservation.created_at.desc())
    )
    res_confirmed = await db.execute(stmt_confirmed)
    confirmed_reservations = [
        format_partner_reservation_out(r) for r in res_confirmed.scalars().all()
    ]

    return DashboardOut(
        restaurant=rest_out,
        active_deals=active_deals_out,
        pending_reservations=pending_reservations,
        confirmed_reservations=confirmed_reservations,
    )
