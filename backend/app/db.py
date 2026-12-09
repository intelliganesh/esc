from collections.abc import Generator
import logging

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, make_url

from app.core.config import get_settings


def create_database_engine(database: str | None = None) -> Engine:
    settings = get_settings()
    url = make_url(settings.database_url)
    if database is not None:
        url = url.set(database=database)
    return create_engine(url, pool_pre_ping=True,
                         connect_args={"timeout": settings.db_connect_timeout_seconds},
                         pool_timeout=settings.db_pool_timeout_seconds)


engine = create_database_engine()
logger = logging.getLogger(__name__)


def get_db() -> Generator[Engine, None, None]:
    yield engine


def check_database_connection() -> bool:
    try:
        with engine.connect() as connection:
            connection.execute(text("SELECT 1"))
        return True
    except Exception:
        logger.exception("Database health check failed.")
        return False

