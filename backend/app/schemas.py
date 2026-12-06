from datetime import datetime
from typing import Literal, Optional
from pydantic import BaseModel, ConfigDict, Field


# ── Shared ────────────────────────────────────────────────────────────────────

class OrmBase(BaseModel):
    model_config = ConfigDict(from_attributes=True)


# ── Auth ──────────────────────────────────────────────────────────────────────

class StudentOtpRequestIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)


class StudentOtpRequestOut(BaseModel):
    sent: bool = True
    expires_in_seconds: int = 600
    dev_otp: Optional[str] = None


class StudentOtpVerifyIn(BaseModel):
    email: str = Field(min_length=5, max_length=255)
    code: str = Field(min_length=6, max_length=6)
    name: str = Field(min_length=2, max_length=120)
    department: str = Field(default="Computer Science", min_length=2, max_length=100)
    is_vegetarian: bool = False


class PartnerLoginIn(BaseModel):
    restaurant_id: int
    passcode: str = Field(min_length=4, max_length=16)


class PartnerSessionOut(BaseModel):
    restaurant_id: int
    restaurant_name: str
    role: Literal["partner"] = "partner"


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
    email: Optional[str] = None
    email_verified: bool = False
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
    portions_total: int = 6
    portions_remaining: int = 6
    # Joined fields (populated by query)
    restaurant: Optional[RestaurantOut] = None
    item: Optional[MenuItemOut] = None


class FlashDealDetail(FlashDealOut):
    score: float = 0.0  # from joined SurplusEvent


class BreakWindowStatusOut(OrmBase):
    id: int
    label: str
    start_time: str
    end_time: str
    status: Literal["completed", "active", "upcoming"]
    status_label: str
    is_current: bool
    avg_discount_pct: int


class BreakScheduleOut(BaseModel):
    current_time_ist: str
    active_window_label: Optional[str] = None
    next_window_label: Optional[str] = None
    windows: list[BreakWindowStatusOut]
    categories: list[str]
    completed_meals_count: int = 0
    restaurants_count: int = 0


class SurplusPublishIn(BaseModel):
    item_id: int
    quantity: int = Field(default=6, ge=1, le=50)
    window_minutes: int = Field(default=45, ge=15, le=120)
    discount_pct: Optional[int] = Field(default=None, ge=25, le=65)


# ── Reservation ───────────────────────────────────────────────────────────────

class ReservationCreate(BaseModel):
    flash_deal_id: int
    student_id: Optional[int] = None
    quantity: int = Field(default=1, ge=1, le=3)
    payment_method: Literal["razorpay_upi", "upi", "counter"] = "razorpay_upi"
    transaction_id: Optional[str] = Field(default=None, max_length=64)


class ReservationReject(BaseModel):
    rejection_reason: str = Field(
        min_length=3,
        max_length=200,
        examples=["item_unavailable", "quantity_reduced", "kitchen_closed"],
    )


class ReservationCompleteIn(BaseModel):
    pickup_code: str = Field(pattern=r"^\d{4}$")


class ReservationOut(OrmBase):
    id: int
    flash_deal_id: int
    student_id: int
    quantity: int
    status: str
    rejection_reason: Optional[str] = None
    payment_method: str = "razorpay_upi"
    payment_status: str = "pending"
    pickup_code: Optional[str] = None
    transaction_id: Optional[str] = None
    razorpay_order_id: Optional[str] = None
    payment_expires_at: Optional[datetime] = None
    created_at: datetime
    pickup_deadline: datetime
    # Joined display fields for Student Holds & Partner POS cards
    item_name: Optional[str] = None
    restaurant_name: Optional[str] = None
    student_name: Optional[str] = None
    unit_price: Optional[int] = None
    total_price: Optional[int] = None


class PartnerReservationOut(OrmBase):
    """Partner-facing reservation ticket projection — intentionally withholds pickup_code."""

    id: int
    flash_deal_id: int
    student_id: int
    quantity: int
    status: str
    rejection_reason: Optional[str] = None
    payment_method: str = "razorpay_upi"
    payment_status: str = "pending"
    transaction_id: Optional[str] = None
    payment_expires_at: Optional[datetime] = None
    created_at: datetime
    pickup_deadline: datetime
    item_name: Optional[str] = None
    restaurant_name: Optional[str] = None
    student_name: Optional[str] = None
    unit_price: Optional[int] = None
    total_price: Optional[int] = None


class ReservationCheckoutOut(BaseModel):
    reservation: ReservationOut
    razorpay_order_id: str
    amount_paise: int
    currency: str = "INR"
    razorpay_key_id: str = ""
    test_mode: bool = False
    payment_expires_at: datetime


class RazorpayVerifyIn(BaseModel):
    reservation_id: int
    razorpay_order_id: str
    razorpay_payment_id: str
    razorpay_signature: str


# ── Restaurant Dashboard ──────────────────────────────────────────────────────

class DashboardOut(BaseModel):
    restaurant: RestaurantOut
    active_deals: list[FlashDealOut]
    pending_reservations: list[PartnerReservationOut]
    confirmed_reservations: list[PartnerReservationOut]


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
    reservation: PartnerReservationOut


# ── Swiggy MCP Bridge ─────────────────────────────────────────────────────────

class SwiggyMcpStatusOut(BaseModel):
    food_endpoint: str
    dineout_endpoint: str
    token_configured: bool
    mode: str
    supported_tools: list[str]
    auth_protocol: str = "OAuth 2.1 + PKCE (Streamable HTTP JSON-RPC 2.0)"


class SwiggyMcpSyncIn(BaseModel):
    query: str = Field(default="Shivamogga JNNCE", max_length=120)
    server: Literal["food", "dineout"] = "food"
    lat: float = 13.9299
    lng: float = 75.5681
    limit: int = Field(default=3, ge=1, le=8)


class SwiggyMcpSyncedDealOut(BaseModel):
    deal_id: int
    restaurant_name: str
    item_name: str
    category: str
    is_vegetarian: bool
    base_price: int
    discount_pct: int
    portions_remaining: int


class SwiggyMcpSyncOut(BaseModel):
    status: str
    server_used: str
    endpoint: str
    mode: str
    fallback_reason: Optional[str] = None
    tool_calls: list[str]
    synced_count: int
    deals: list[SwiggyMcpSyncedDealOut]
