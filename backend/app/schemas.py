from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, Field, ConfigDict


# ── Shared ────────────────────────────────────────────────────────────────────

class OrmBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ── Restaurant ────────────────────────────────────────────────────────────────

class RestaurantOut(OrmBase):
    id: int
    name: str
    lat: float
    lng: float
    cuisine_type: str
    avg_prep_time_min: int
    reliability_score: float


# ── MenuItem ──────────────────────────────────────────────────────────────────

class MenuItemOut(OrmBase):
    id: int
    restaurant_id: int
    name: str
    base_price: int
    category: str
    is_vegetarian: bool


# ── Student ───────────────────────────────────────────────────────────────────

class StudentSessionIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    department: str = Field(default="Computer Science", min_length=2, max_length=100)
    is_vegetarian: bool = False


class StudentOut(OrmBase):
    id: int
    name: str
    college_id: int
    department: str
    notification_pref: bool
    is_vegetarian: bool
    max_budget: int


# ── FlashDeal & Live Surplus Publishing ──────────────────────────────────────

class FlashDealOut(OrmBase):
    id: int
    surplus_event_id: int
    discount_pct: int
    ai_recommended_discount: int
    gemini_reasoning_snippet: Optional[str]
    deal_window_start: datetime
    deal_window_end: datetime
    # Joined fields (populated by query)
    restaurant: Optional[RestaurantOut] = None
    item: Optional[MenuItemOut] = None


class FlashDealDetail(FlashDealOut):
    score: float = 0.0  # from joined SurplusEvent


class SurplusPublishIn(BaseModel):
    item_id: int
    quantity: int = Field(default=6, ge=1, le=50)
    window_minutes: int = Field(default=45, ge=15, le=120)
    discount_pct: Optional[int] = Field(default=None, ge=25, le=65)


# ── Reservation ───────────────────────────────────────────────────────────────

class ReservationCreate(BaseModel):
    flash_deal_id: int
    student_id: int
    quantity: int = Field(default=1, ge=1, le=5)
    payment_method: Literal["upi", "counter"] = "counter"
    transaction_id: Optional[str] = Field(default=None, max_length=64)


class ReservationReject(BaseModel):
    rejection_reason: str = Field(
        min_length=3,
        max_length=200,
        examples=["item_unavailable", "quantity_reduced", "kitchen_closed"],
    )


class ReservationOut(OrmBase):
    id: int
    flash_deal_id: int
    student_id: int
    quantity: int
    status: str
    rejection_reason: Optional[str]
    payment_method: str = "counter"
    payment_status: str = "pay_at_counter"
    pickup_code: Optional[str] = None
    transaction_id: Optional[str] = None
    created_at: datetime
    pickup_deadline: datetime
    # Joined display fields for Student Holds & Partner POS cards
    item_name: Optional[str] = None
    restaurant_name: Optional[str] = None
    student_name: Optional[str] = None
    unit_price: Optional[int] = None
    total_price: Optional[int] = None


# ── Restaurant Dashboard ──────────────────────────────────────────────────────

class DashboardOut(BaseModel):
    restaurant: RestaurantOut
    active_deals: list[FlashDealOut]
    pending_reservations: list[ReservationOut]
    confirmed_reservations: list[ReservationOut]


# ── SSE Events ────────────────────────────────────────────────────────────────

class SSENewDeal(BaseModel):
    type: str = "new_deal"
    deal: FlashDealOut


class SSEBreakBell(BaseModel):
    type: str = "break_bell"
    deal_count: int
    deals: list[FlashDealOut]


class SSEReservationUpdate(BaseModel):
    type: str = "reservation_update"
    reservation: ReservationOut


class SSENewReservation(BaseModel):
    type: str = "new_reservation"
    reservation: ReservationOut
