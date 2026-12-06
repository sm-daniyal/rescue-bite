import asyncio
import atexit
import os
from pathlib import Path
import tempfile

# Force pytest to use an isolated temporary database instead of rescuebite_dev.db
_TEST_TMP_DIR = tempfile.TemporaryDirectory(prefix="rescuebite_pytest_")
atexit.register(_TEST_TMP_DIR.cleanup)

_TEST_DB_PATH = Path(_TEST_TMP_DIR.name) / "rescuebite_test.db"
os.environ["DATABASE_URL"] = f"sqlite+aiosqlite:///{_TEST_DB_PATH.as_posix()}"
os.environ.setdefault("ENVIRONMENT", "development")

import pytest  # noqa: E402
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine  # noqa: E402

import app.database as app_db  # noqa: E402
from app.config import settings  # noqa: E402


@pytest.fixture(scope="session", autouse=True)
def _bind_isolated_test_database() -> None:
    """Guarantee all tests run against the temporary DB and dispose cleanly on exit."""
    test_url = f"sqlite+aiosqlite:///{_TEST_DB_PATH.as_posix()}"
    settings.database_url = test_url
    test_engine = create_async_engine(test_url, echo=False, future=True)
    test_session_factory = async_sessionmaker(
        test_engine,
        class_=AsyncSession,
        expire_on_commit=False,
    )
    app_db.engine = test_engine
    app_db.AsyncSessionLocal = test_session_factory
    yield
    asyncio.run(test_engine.dispose())
