from typing import AsyncGenerator

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import settings

engine = create_async_engine(
    settings.database_url,
    echo=False,
    future=True,
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncGenerator[AsyncSession, None]:
    async with AsyncSessionLocal() as session:
        yield session


async def _ensure_sqlite_columns(conn, table_name: str, migrations: dict[str, str]) -> None:
    res = await conn.execute(text(f"PRAGMA table_info({table_name})"))
    existing = {row[1] for row in res.fetchall()}
    for col_name, col_def in migrations.items():
        if col_name not in existing:
            await conn.execute(text(f"ALTER TABLE {table_name} ADD COLUMN {col_name} {col_def}"))


async def create_all_tables() -> None:
    """Create tables in development mode and safely upgrade local SQLite schemas."""
    async with engine.begin() as conn:
        from app import models  # noqa: F401 — registers all ORM classes
        await conn.run_sync(Base.metadata.create_all)

        if settings.database_url.startswith("sqlite"):
            await _ensure_sqlite_columns(
                conn,
                "restaurants",
                {"partner_passcode_hash": "VARCHAR(255)"},
            )
            await _ensure_sqlite_columns(
                conn,
                "students",
                {"email": "VARCHAR(255)", "email_verified": "BOOLEAN DEFAULT 0"},
            )
            await _ensure_sqlite_columns(
                conn,
                "flash_deals",
                {"portions_total": "INTEGER DEFAULT 6", "portions_remaining": "INTEGER DEFAULT 6"},
            )
            await _ensure_sqlite_columns(
                conn,
                "reservations",
                {
                    "payment_method": "VARCHAR(24) DEFAULT 'razorpay_upi'",
                    "payment_status": "VARCHAR(24) DEFAULT 'pending'",
                    "pickup_code": "VARCHAR(8)",
                    "transaction_id": "VARCHAR(64)",
                    "razorpay_order_id": "VARCHAR(64)",
                    "razorpay_payment_id": "VARCHAR(64)",
                    "razorpay_refund_id": "VARCHAR(64)",
                    "unit_price_snapshot": "INTEGER",
                    "total_price_snapshot": "INTEGER",
                    "payment_expires_at": "DATETIME",
                    "pin_attempts": "INTEGER DEFAULT 0",
                },
            )
