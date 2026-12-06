import json
import secrets

from fastapi import APIRouter, Depends, HTTPException, Request, status
from sqlalchemy import select
from sqlalchemy.ext.asyncio import AsyncSession

from app.database import get_db
from app.models import FlashDeal, Reservation, Student
from app.routers.auth import get_current_student
from app.routers.reservations import (
    format_partner_reservation_out,
    format_reservation_out,
    load_reservation_full,
)
from app.schemas import RazorpayVerifyIn, ReservationOut
from app.services.razorpay_service import (
    issue_razorpay_refund,
    verify_checkout_signature,
    verify_webhook_signature,
)
from app.services.sse_dispatcher import dispatcher
from app.utils.time import ensure_utc, utc_now

router = APIRouter()


async def _settle_paid_reservation(
    db: AsyncSession,
    reservation: Reservation,
    razorpay_payment_id: str,
) -> tuple[Reservation, bool, bool]:
    """
    Idempotently transition an awaiting_payment reservation to paid/pending + generate 4-digit PIN.
    Returns (reservation, already_processed, late_refunded).
    """
    if reservation.payment_status == "paid":
        return reservation, True, False

    now = utc_now()
    if reservation.status == "payment_expired" or (
        reservation.payment_expires_at and ensure_utc(reservation.payment_expires_at) <= now
    ):
        # Lease expired before payment arrived — trigger refund instead of overselling
        if reservation.status == "awaiting_payment":
            reservation.status = "payment_expired"
            deal = await db.get(FlashDeal, reservation.flash_deal_id)
            if deal and ensure_utc(deal.deal_window_end) > now:
                deal.portions_remaining += reservation.quantity
        reservation.razorpay_payment_id = razorpay_payment_id
        amount = reservation.total_price_snapshot or 0
        refund_id = await issue_razorpay_refund(razorpay_payment_id, amount)
        if refund_id:
            reservation.razorpay_refund_id = refund_id
            reservation.payment_status = "refunded"
        else:
            reservation.payment_status = "refund_pending"
        await db.commit()
        await db.refresh(reservation)
        return reservation, False, True

    reservation.status = "pending"
    reservation.payment_status = "paid"
    reservation.razorpay_payment_id = razorpay_payment_id
    reservation.transaction_id = razorpay_payment_id
    if not reservation.pickup_code:
        reservation.pickup_code = f"{secrets.randbelow(9000) + 1000}"

    await db.commit()
    full_res = await load_reservation_full(db, reservation.id)
    assert full_res is not None

    student_out = format_reservation_out(full_res, include_pin=True)
    partner_out = format_partner_reservation_out(full_res)

    if full_res.flash_deal and full_res.flash_deal.surplus_event:
        await dispatcher.notify_restaurant(
            restaurant_id=full_res.flash_deal.surplus_event.restaurant_id,
            event={"type": "new_reservation", "reservation": partner_out.model_dump(mode="json")},
        )
    await dispatcher.notify_student(
        student_id=full_res.student_id,
        event={"type": "reservation_update", "reservation": student_out.model_dump(mode="json")},
    )
    return full_res, False, False


@router.post("/razorpay/verify", response_model=ReservationOut)
async def verify_razorpay_checkout(
    payload: RazorpayVerifyIn,
    current_student: Student = Depends(get_current_student),
    db: AsyncSession = Depends(get_db),
) -> ReservationOut:
    """Verify Razorpay client checkout callback signature and activate student pickup PIN."""
    res = await load_reservation_full(db, payload.reservation_id)
    if not res:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Reservation not found")
    if res.student_id != current_student.id:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Reservation belongs to another student")
    if res.razorpay_order_id != payload.razorpay_order_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mismatched Razorpay order ID")

    if not verify_checkout_signature(
        payload.razorpay_order_id,
        payload.razorpay_payment_id,
        payload.razorpay_signature,
    ):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Razorpay payment signature")

    settled, _, late_refunded = await _settle_paid_reservation(db, res, payload.razorpay_payment_id)
    if late_refunded:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="Payment arrived after 5-minute lease expired; automated refund initiated",
        )
    return format_reservation_out(settled, include_pin=True)


@router.post("/razorpay/webhook")
async def razorpay_webhook(
    request: Request,
    db: AsyncSession = Depends(get_db),
) -> dict[str, object]:
    """Handle authoritative server-to-server Razorpay payment.captured webhooks."""
    raw_body = await request.body()
    sig = request.headers.get("X-Razorpay-Signature")
    if not verify_webhook_signature(raw_body, sig):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid Razorpay webhook signature")

    try:
        body = json.loads(raw_body.decode("utf-8"))
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid JSON webhook body") from exc

    payment_entity = body.get("payload", {}).get("payment", {}).get("entity", {})
    order_id = payment_entity.get("order_id")
    payment_id = payment_entity.get("id")
    if not order_id or not payment_id:
        return {"ok": True, "ignored": True}

    existing_by_pid = (
        await db.execute(select(Reservation).where(Reservation.razorpay_payment_id == payment_id))
    ).scalar_one_or_none()
    if existing_by_pid is not None and existing_by_pid.payment_status == "paid":
        return {"ok": True, "already_processed": True}

    res = (
        await db.execute(select(Reservation).where(Reservation.razorpay_order_id == order_id))
    ).scalar_one_or_none()
    if not res:
        return {"ok": True, "ignored": True}

    _, already_processed, late_refunded = await _settle_paid_reservation(db, res, payment_id)
    return {
        "ok": True,
        "already_processed": already_processed,
        "late_refunded": late_refunded,
    }
