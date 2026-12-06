"""Initial Stage B schema migration (UTC TIMESTAMPTZ, OTP, Razorpay, Inventory).

Revision ID: 001_stage_b_schema
Revises:
Create Date: 2026-12-03
"""
from typing import Sequence, Union

from alembic import op
import sqlalchemy as sa

revision: str = "001_stage_b_schema"
down_revision: Union[str, None] = None
branch_labels: Union[str, Sequence[str], None] = None
depends_on: Union[str, Sequence[str], None] = None


def upgrade() -> None:
    op.create_table(
        "restaurants",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("lat", sa.Float(), nullable=False),
        sa.Column("lng", sa.Float(), nullable=False),
        sa.Column("cuisine_type", sa.String(length=100), nullable=False),
        sa.Column("avg_prep_time_min", sa.Integer(), nullable=False, server_default="10"),
        sa.Column("reliability_score", sa.Float(), nullable=False, server_default="1.0"),
        sa.Column("partner_passcode_hash", sa.String(length=255), nullable=True),
    )
    op.create_index("ix_restaurants_lat_lng", "restaurants", ["lat", "lng"])

    op.create_table(
        "students",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("email", sa.String(length=255), nullable=True, unique=True),
        sa.Column("email_verified", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("college_id", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("department", sa.String(length=100), nullable=False),
        sa.Column("notification_pref", sa.Boolean(), nullable=False, server_default=sa.true()),
        sa.Column("is_vegetarian", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("max_budget", sa.Integer(), nullable=False, server_default="150"),
    )

    op.create_table(
        "otp_challenges",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("code_hash", sa.String(length=255), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("consumed_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
    )
    op.create_index("ix_otp_challenges_email", "otp_challenges", ["email"])

    op.create_table(
        "break_windows",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("college_id", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("label", sa.String(length=100), nullable=False),
        sa.Column("start_time", sa.Time(), nullable=False),
        sa.Column("end_time", sa.Time(), nullable=False),
        sa.Column("days_of_week", sa.String(length=20), nullable=False, server_default="1,2,3,4,5"),
    )

    op.create_table(
        "menu_items",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("restaurant_id", sa.Integer(), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("name", sa.String(length=200), nullable=False),
        sa.Column("base_price", sa.Integer(), nullable=False),
        sa.Column("category", sa.String(length=100), nullable=False),
        sa.Column("is_vegetarian", sa.Boolean(), nullable=False, server_default=sa.false()),
    )

    op.create_table(
        "inventory_snapshots",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("restaurant_id", sa.Integer(), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("menu_items.id"), nullable=False),
        sa.Column("timestamp", sa.DateTime(timezone=True), nullable=False),
        sa.Column("quantity_available", sa.Integer(), nullable=False),
        sa.Column("avg_daily_sold", sa.Float(), nullable=False),
        sa.Column("confidence_score", sa.Float(), nullable=False, server_default="0.7"),
    )
    op.create_index("ix_inventory_snapshots_item_time", "inventory_snapshots", ["item_id", "timestamp"])

    op.create_table(
        "surplus_events",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("restaurant_id", sa.Integer(), sa.ForeignKey("restaurants.id"), nullable=False),
        sa.Column("item_id", sa.Integer(), sa.ForeignKey("menu_items.id"), nullable=False),
        sa.Column("triggered_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(length=20), nullable=False, server_default="active"),
        sa.Column("score", sa.Float(), nullable=False),
        sa.CheckConstraint("status IN ('active','expired','fulfilled','cancelled')"),
    )
    op.create_index("ix_surplus_events_status_expires", "surplus_events", ["status", "expires_at"])

    op.create_table(
        "flash_deals",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("surplus_event_id", sa.Integer(), sa.ForeignKey("surplus_events.id"), nullable=False, unique=True),
        sa.Column("discount_pct", sa.Integer(), nullable=False),
        sa.Column("ai_recommended_discount", sa.Integer(), nullable=False),
        sa.Column("gemini_reasoning_snippet", sa.Text(), nullable=True),
        sa.Column("deal_window_start", sa.DateTime(timezone=True), nullable=False),
        sa.Column("deal_window_end", sa.DateTime(timezone=True), nullable=False),
        sa.Column("portions_total", sa.Integer(), nullable=False, server_default="6"),
        sa.Column("portions_remaining", sa.Integer(), nullable=False, server_default="6"),
        sa.CheckConstraint("portions_remaining >= 0"),
    )
    op.create_index("ix_flash_deals_window_end", "flash_deals", ["deal_window_end"])

    op.create_table(
        "reservations",
        sa.Column("id", sa.Integer(), primary_key=True),
        sa.Column("flash_deal_id", sa.Integer(), sa.ForeignKey("flash_deals.id"), nullable=False),
        sa.Column("student_id", sa.Integer(), sa.ForeignKey("students.id"), nullable=False),
        sa.Column("quantity", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("rejection_reason", sa.String(length=200), nullable=True),
        sa.Column("payment_method", sa.String(length=24), nullable=False, server_default="razorpay_upi"),
        sa.Column("payment_status", sa.String(length=24), nullable=False, server_default="pending"),
        sa.Column("pickup_code", sa.String(length=8), nullable=True),
        sa.Column("transaction_id", sa.String(length=64), nullable=True),
        sa.Column("razorpay_order_id", sa.String(length=64), nullable=True, unique=True),
        sa.Column("razorpay_payment_id", sa.String(length=64), nullable=True, unique=True),
        sa.Column("razorpay_refund_id", sa.String(length=64), nullable=True),
        sa.Column("unit_price_snapshot", sa.Integer(), nullable=True),
        sa.Column("total_price_snapshot", sa.Integer(), nullable=True),
        sa.Column("payment_expires_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("pin_attempts", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("created_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("pickup_deadline", sa.DateTime(timezone=True), nullable=False),
        sa.CheckConstraint(
            "status IN ('awaiting_payment','pending','confirmed','rejected','completed','no_show','payment_expired')"
        ),
        sa.CheckConstraint(
            "payment_status IN ('pending','paid','expired','refund_pending','refunded','pay_at_counter')"
        ),
    )
    op.create_index("ix_reservations_deal_status", "reservations", ["flash_deal_id", "status"])


def downgrade() -> None:
    op.drop_table("reservations")
    op.drop_table("flash_deals")
    op.drop_table("surplus_events")
    op.drop_table("inventory_snapshots")
    op.drop_table("menu_items")
    op.drop_table("break_windows")
    op.drop_table("otp_challenges")
    op.drop_table("students")
    op.drop_table("restaurants")
