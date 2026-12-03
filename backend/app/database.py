from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine
from sqlalchemy.orm import DeclarativeBase

from app.config import settings

# SQLite for local dev; swap DATABASE_URL for Supabase postgres in production
engine = create_async_engine(
    settings.database_url,
    echo=settings.environment == "development",
    future=True,
)

AsyncSessionLocal = async_sessionmaker(
    engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


class Base(DeclarativeBase):
    pass


async def get_db() -> AsyncSession:  # type: ignore[return]
    async with AsyncSessionLocal() as session:
        yield session


async def create_all_tables() -> None:
    """Create all tables and safely add lightweight columns for local SQLite upgrades."""
    async with engine.begin() as conn:
        from app import models  # noqa: F401 — registers all ORM classes
        await conn.run_sync(Base.metadata.create_all)

        # Safe column migrations for existing local SQLite DBs
        if settings.database_url.startswith("sqlite"):
            res = await conn.execute(text("PRAGMA table_info(reservations)"))
            existing_cols = {row[1] for row in res.fetchall()}
            migrations = {
                "payment_method": "VARCHAR(20) DEFAULT 'counter'",
                "payment_status": "VARCHAR(24) DEFAULT 'pay_at_counter'",
                "pickup_code": "VARCHAR(8)",
                "transaction_id": "VARCHAR(64)",
            }
            for col_name, col_def in migrations.items():
                if col_name not in existing_cols:
                    await conn.execute(
                        text(f"ALTER TABLE reservations ADD COLUMN {col_name} {col_def}")
                    )
