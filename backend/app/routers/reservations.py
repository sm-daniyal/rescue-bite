from datetime import timedelta
import hmac
import secrets
from typing import Optional

from fastapi import APIRouter, Depends, HTTPException, status
from sqlalchemy import and_, select, update
from sqlalchemy.ext.asyncio import AsyncSession
from sqlalchemy.orm import selectinload

from app.config import settings
from app.database import get_db
from app.models import FlashDeal, Reservation, Restaurant, Student, SurplusEvent
from app.routers.auth import get_current_partner, get_current_student
from app.schemas import (
    PartnerReservationOut,
    ReservationCheckoutOut,
    ReservationCompleteIn,
    ReservationCreate,
    ReservationOut,
    ReservationReject,
)
from app.services.expiry_worker import sweep_expired_holds
from app.services.razorpay_service import (
    RazorpayConfigurationError,
    create_razorpay_order,
    issue_razorpay_refund,
)
from app.services.sse_dispatcher import dispatcher
from app.utils.time import ensure_utc, utc_now

router = APIRouter()


def _extract_display_fields(reservation: Reservation) -> dict[str, object]:
    item_name = None
    restaurant_name = None
    unit_price = reservation.unit_price_snapshot
    total_price = reservation.total_price_snapshot
    student_name = reservation.student.name if reservation.student else None

    deal = reservation.flash_deal
    if deal and deal.surplus_event:
        if deal.surplus_event.restaurant:
            restaurant_name = deal.surplus_event.restaurant.name
        if deal.surplus_event.item:
            item = deal.surplus_event.item
            item_name = item.name
            if unit_price is None:
                unit_price = round(item.base_price * (1 - deal.discount_pct / 100))
            if total_price is None:
                total_price = unit_price * reservation.quantity

    return {
        "item_name": item_name,
        "restaurant_name": restaurant_name,
        "student_name": student_name,
        "unit_price": unit_price,
        "total_price": total_price,
    }


def format_reservation_out(reservation: Reservation, *, include_pin: bool = True) -> ReservationOut:
    """Build enriched ReservationOut with dish, restaurant, student, and payment metadata."""
    display = _extract_display_fields(reservation)
    pin_value = (
        reservation.pickup_code
        if include_pin and reservation.payment_status == "paid"
        else None
    )

    return ReservationOut(
        id=reservation.id,
        flash_deal_id=reservation.flash_deal_id,
        student_id=reservation.student_id,
        quantity=reservation.quantity,
        status=reservation.status,
        rejection_reason=reservation.rejection_reason,
        payment_method=reservation.payment_method,
        payment_status=reservation.payment_status,
        pickup_code=pin_value,
        transaction_id=reservation.transaction_id,
        razorpay_order_id=reservation.razorpay_order_id,
        payment_expires_at=(
            ensure_utc(reservation.payment_expires_at)
            if reservation.payment_expires_at
            else None
        ),
        created_at=ensure_utc(reservation.created_at),
        pickup_deadline=ensure_utc(reservation.pickup_deadline),
        item_name=display["item_name"],  # type: ignore[arg-type]
        restaurant_name=display["restaurant_name"],  # type: ignore[arg-type]
        student_name=display["student_name"],  # type: ignore[arg-type]
        unit_price=display["unit_price"],  # type: ignore[arg-type]
        total_price=display["total_price"],  # type: ignore[arg-type]
    )


def format_partner_reservation_out(reservation: Reservation) -> PartnerReservationOut:
    """Partner projection — explicitly omits pickup_code so counter handoff requires customer PIN."""
    display = _extract_display_fields(reservation)
    return PartnerReservationOut(
        id=reservation.id,
        flash_deal_id=reservation.flash_deal_id,
        student_id=reservation.student_id,
        quantity=reservation.quantity,
        status=reservation.status,
        rejection_reason=reservation.rejection_reason,
        payment_method=reservation.payment_method,
        payment_status=reservation.payment_status,
        transaction_id=reservation.transaction_id,
        payment_expires_at=(
            ensure_utc(reservation.payment_expires_at)
            if reservation.payment_expires_at
            else None
        ),
        created_at=ensure_utc(reservation.created_at),
        pickup_deadline=ensure_utc(reservation.pickup_deadline),
        item_name=display["item_name"],  # type: ignore[arg-type]
        restaurant_name=display["restaurant_name"],  # type: ignore[arg-type]
        student_name=display["student_name"],  # type: ignore[arg-type]
        unit_price=display["unit_price"],  # type: ignore[arg-type]
        total_price=display["total_price"],  # type: ignore[arg-type]
    )


async def load_reservation_full(db: AsyncSession, res_id: int) -> Reservation | None:
    stmt = (
        select(Reservation)
        .where(Reservation.id == res_id)
        .options(
            selectinload(Reservation.student),
            selectinload(Reservation.flash_deal)
            .selectinload(FlashDeal.surplus_event)
            .selectinload(SurplusEvent.item),
            selectinload(Reservation.flash_deal)
            .selectinload(FlashDeal.surplus_event)
            .selectinload(SurplusEvent.restaurant),
        )
    )
    res = await db.execute(stmt)
    return res.scalar_one_or_none()


def _assert_partner_owns(reservation: Reservation, partner: Restaurant) -> None:
    event = reservation.flash_deal.surplus_event if reservation.flash_deal else None
    if not event or event.restaurant_id != partner.id:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Reservation does not belong to your authenticated kitchen outlet",
        )


@router.get("/active", response_model=Optional[ReservationOut])
async def get_active_reservation(
    current_student: Student = Depends(get_current_student),
    db: AsyncSession = Depends(get_db),
) -> Optional[ReservationOut]:
    """Return the authenticated student's active reservation for page-reload and SSE recovery."""
    await sweep_expired_holds(db)

    res = (
        await db.execute(
            select(Reservation)
            .where(
                Reservation.student_id == current_student.id,
                Reservation.status.in_(["awaiting_payment", "pending", "confirmed"]),
            )
            .options(
                selectinload(Reservation.student),
                selectinload(Reservation.flash_deal)
                .selectinload(FlashDeal.surplus_event)
                .selectinload(SurplusEvent.item),
                selectinload(Reservation.flash_deal)
                .selectinload(FlashDeal.surplus_event)
                .selectinload(SurplusEvent.restaurant),
            )
            .order_by(Reservation.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    if res:
        return format_reservation_out(res)

    recent_cutoff = utc_now() - timedelta(minutes=15)
    recent = (
        await db.execute(
            select(Reservation)
            .where(
                Reservation.student_id == current_student.id,
                Reservation.created_at >= recent_cutoff,
                Reservation.status.in_(["completed", "rejected", "payment_expired"]),
            )
            .options(
                selectinload(Reservation.student),
                selectinload(Reservation.flash_deal)
                .selectinload(FlashDeal.surplus_event)
                .selectinload(SurplusEvent.item),
                selectinload(Reservation.flash_deal)
                .selectinload(FlashDeal.surplus_event)
                .selectinload(SurplusEvent.restaurant),
            )
            .order_by(Reservation.created_at.desc())
            .limit(1)
        )
    ).scalar_one_or_none()

    return format_reservation_out(recent) if recent else None


@router.post("", response_model=ReservationCheckoutOut, status_code=status.HTTP_201_CREATED)
@router.post("/", response_model=ReservationCheckoutOut, status_code=status.HTTP_201_CREATED, include_in_schema=False)
async def create_reservation(
    payload: ReservationCreate,
    current_student: Student = Depends(get_current_student),
    db: AsyncSession = Depends(get_db),
) -> ReservationCheckoutOut:
    """
    Atomically lock finite FlashDeal portions under a 5-minute Razorpay UPI payment lease
    and return the Razorpay Order payload for prepaid checkout.
    """
    await sweep_expired_holds(db)
    now = utc_now()

    stmt = (
        select(FlashDeal)
        .where(FlashDeal.id == payload.flash_deal_id)
        .options(
            selectinload(FlashDeal.surplus_event).selectinload(SurplusEvent.item),
        )
    )
    deal = (await db.execute(stmt)).scalar_one_or_none()

    if not deal:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Flash deal not found")
    if not deal.surplus_event or deal.surplus_event.status != "active":
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Flash deal is no longer active")
    if ensure_utc(deal.deal_window_end) <= now:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Flash deal window has expired")

    existing_active = (
        await db.execute(
            select(Reservation).where(
                and_(
                    Reservation.flash_deal_id == payload.flash_deal_id,
                    Reservation.student_id == current_student.id,
                    Reservation.status.in_(["awaiting_payment", "pending", "confirmed"]),
                )
            )
        )
    ).scalar_one_or_none()
    if existing_active is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Student already has an active reservation for this deal",
        )

    item = deal.surplus_event.item
    base_price = item.base_price if item else 100
    unit_price = round(base_price * (1 - deal.discount_pct / 100))
    total_price = unit_price * payload.quantity

    # Atomic portion decrement
    upd_stmt = (
        update(FlashDeal)
        .where(
            FlashDeal.id == deal.id,
            FlashDeal.portions_remaining >= payload.quantity,
            FlashDeal.deal_window_end > now,
        )
        .values(portions_remaining=FlashDeal.portions_remaining - payload.quantity)
        .execution_options(synchronize_session=False)
    )
    upd_res = await db.execute(upd_stmt)
    if not upd_res.rowcount:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Requested portions are no longer available",
        )

    try:
        order = await create_razorpay_order(
            amount_inr=total_price,
            receipt=f"rb_deal_{deal.id}_stu_{current_student.id}_{secrets.token_hex(3)}",
        )
    except RazorpayConfigurationError as exc:
        await db.rollback()
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except Exception as exc:
        await db.rollback()
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="Failed to create Razorpay UPI payment order",
        ) from exc

    payment_expires_at = now + timedelta(minutes=settings.payment_lease_minutes)
    pickup_deadline = now + timedelta(minutes=settings.reservation_hold_minutes)

    reservation = Reservation(
        flash_deal_id=deal.id,
        student_id=current_student.id,
        quantity=payload.quantity,
        status="awaiting_payment",
        payment_method="razorpay_upi",
        payment_status="pending",
        pickup_code=None,
        razorpay_order_id=order["id"],
        unit_price_snapshot=unit_price,
        total_price_snapshot=total_price,
        payment_expires_at=payment_expires_at,
        pin_attempts=0,
        created_at=now,
        pickup_deadline=pickup_deadline,
    )
    db.add(reservation)
    await db.commit()

    full_res = await load_reservation_full(db, reservation.id)
    assert full_res is not None
    out = format_reservation_out(full_res, include_pin=False)

    return ReservationCheckoutOut(
        reservation=out,
        razorpay_order_id=order["id"],
        amount_paise=order["amount"],
        currency=order["currency"],
        razorpay_key_id=order["key_id"],
        test_mode=bool(order["test_mode"]),
        payment_expires_at=payment_expires_at,
    )


@router.patch("/{id}/confirm", response_model=PartnerReservationOut)
async def confirm_reservation(
    id: int,
    partner: Restaurant = Depends(get_current_partner),
    db: AsyncSession = Depends(get_db),
) -> PartnerReservationOut:
    """Restaurant confirms a paid student reservation."""
    now = utc_now()
    reservation = await load_reservation_full(db, id)
    if not reservation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found")

    _assert_partner_owns(reservation, partner)

    if reservation.status != "pending":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot confirm reservation with status '{reservation.status}'",
        )

    if reservation.payment_status != "paid":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Reservation payment has not settled yet",
        )

    if ensure_utc(reservation.pickup_deadline) < now:
        reservation.status = "no_show"
        deal = reservation.flash_deal
        if deal and ensure_utc(deal.deal_window_end) > now:
            await db.execute(
                update(FlashDeal)
                .where(FlashDeal.id == deal.id)
                .values(portions_remaining=FlashDeal.portions_remaining + reservation.quantity)
                .execution_options(synchronize_session=False)
            )
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Reservation pickup deadline has expired",
        )

    reservation.status = "confirmed"
    await db.commit()
    await db.refresh(reservation)

    student_out = format_reservation_out(reservation, include_pin=True)
    await dispatcher.notify_student(
        student_id=reservation.student_id,
        event={"type": "reservation_update", "reservation": student_out.model_dump(mode="json")},
    )

    return format_partner_reservation_out(reservation)


@router.patch("/{id}/reject", response_model=PartnerReservationOut)
async def reject_reservation(
    id: int,
    payload: ReservationReject,
    partner: Restaurant = Depends(get_current_partner),
    db: AsyncSession = Depends(get_db),
) -> PartnerReservationOut:
    """Restaurant rejects a reservation, restocks active deals, and refunds paid UPI orders."""
    now = utc_now()
    reservation = await load_reservation_full(db, id)
    if not reservation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found")

    _assert_partner_owns(reservation, partner)

    if reservation.status not in ("pending", "confirmed"):
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail=f"Cannot reject reservation with status '{reservation.status}'",
        )

    reservation.status = "rejected"
    reservation.rejection_reason = payload.rejection_reason

    deal = reservation.flash_deal
    if deal and ensure_utc(deal.deal_window_end) > now:
        await db.execute(
            update(FlashDeal)
            .where(FlashDeal.id == deal.id)
            .values(portions_remaining=FlashDeal.portions_remaining + reservation.quantity)
        )

    if reservation.payment_status == "paid":
        amount = reservation.total_price_snapshot or 0
        refund_id = await issue_razorpay_refund(reservation.razorpay_payment_id, amount)
        if refund_id:
            reservation.razorpay_refund_id = refund_id
            reservation.payment_status = "refunded"
        else:
            reservation.payment_status = "refund_pending"

    await db.commit()
    await db.refresh(reservation)

    student_out = format_reservation_out(reservation, include_pin=False)
    await dispatcher.notify_student(
        student_id=reservation.student_id,
        event={"type": "reservation_update", "reservation": student_out.model_dump(mode="json")},
    )

    return format_partner_reservation_out(reservation)


@router.patch("/{id}/complete", response_model=PartnerReservationOut)
async def complete_reservation(
    id: int,
    payload: ReservationCompleteIn,
    partner: Restaurant = Depends(get_current_partner),
    db: AsyncSession = Depends(get_db),
) -> PartnerReservationOut:
    """Verify student's 4-digit pickup_code before completing counter pickup."""
    reservation = await load_reservation_full(db, id)
    if not reservation:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found")

    _assert_partner_owns(reservation, partner)

    if reservation.status not in ("pending", "confirmed"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Only active paid reservations can be completed (current: '{reservation.status}')",
        )

    if reservation.payment_status != "paid" or not reservation.pickup_code:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Reservation payment has not settled",
        )

    if reservation.pin_attempts >= 5:
        raise HTTPException(
            status_code=status.HTTP_423_LOCKED,
            detail="Maximum PIN attempts exceeded for this reservation",
        )

    submitted_pin = payload.pickup_code.strip()
    if not hmac.compare_digest(submitted_pin, reservation.pickup_code):
        reservation.pin_attempts += 1
        await db.commit()
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Invalid 4-digit pickup PIN",
        )

    reservation.status = "completed"
    await db.commit()
    await db.refresh(reservation)

    student_out = format_reservation_out(reservation, include_pin=True)
    await dispatcher.notify_student(
        student_id=reservation.student_id,
        event={"type": "reservation_update", "reservation": student_out.model_dump(mode="json")},
    )

    return format_partner_reservation_out(reservation)
