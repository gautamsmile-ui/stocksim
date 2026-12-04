"""Test fixtures.

Tests run against PostgreSQL when TEST_DATABASE_URL is set (recommended, and what
CI / docker compose use). Otherwise they fall back to an in-memory SQLite DB.
"""
from __future__ import annotations

import os
import warnings
from datetime import date
from decimal import Decimal

os.environ.setdefault("APP_ENV", "test")
os.environ.setdefault("MARKET_DATA_MODE", "demo")
os.environ.setdefault("SECRET_KEY", "test-secret-key-test-secret-key-0000")
os.environ.setdefault("ADMIN_EMAILS", "admin@test.dev")
os.environ["DATABASE_URL"] = os.environ.get("TEST_DATABASE_URL", "sqlite+pysqlite:///:memory:")

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app import models  # noqa: F401
from app.config import get_settings
from app.db import Base, configure_engine, session_factory
from app.ingestion.service import refresh_snapshot, upsert_prices
from app.ingestion.base import DailyBar
from app.models import Exchange, Stock, User

warnings.filterwarnings("ignore", message=".*Decimal objects natively.*")


@pytest.fixture(scope="session")
def engine():
    url = os.environ["DATABASE_URL"]
    if url.startswith("sqlite"):
        eng = create_engine(url, connect_args={"check_same_thread": False}, poolclass=StaticPool)

        @event.listens_for(eng, "connect")
        def _fk(dbapi_conn, _):
            dbapi_conn.execute("PRAGMA foreign_keys=ON")
    else:
        eng = create_engine(url)
    Base.metadata.drop_all(eng)
    Base.metadata.create_all(eng)
    configure_engine(eng)
    yield eng
    Base.metadata.drop_all(eng)


@pytest.fixture(autouse=True)
def clean_db(engine):
    yield
    with engine.begin() as conn:
        for table in reversed(Base.metadata.sorted_tables):
            conn.execute(table.delete())


@pytest.fixture
def db(engine) -> Session:
    s = session_factory()()
    yield s
    s.close()


@pytest.fixture
def settings():
    return get_settings()


def make_stock(db: Session, symbol="TEST", exchange=Exchange.NSE, **kw) -> Stock:
    s = Stock(
        symbol=symbol,
        exchange=exchange,
        company_name=kw.pop("company_name", f"{symbol} Ltd"),
        currency=kw.pop("currency", "INR" if exchange == Exchange.NSE else "USD"),
        sector=kw.pop("sector", "Test"),
        **kw,
    )
    db.add(s)
    db.commit()
    return s


def set_prices(db: Session, stock: Stock, closes: list[tuple[date, str]], source="test") -> None:
    bars = [DailyBar(d, Decimal(c), Decimal(c), Decimal(c), Decimal(c), 1000) for d, c in closes]
    upsert_prices(db, stock.id, bars, source)
    refresh_snapshot(db, stock.id)
    db.commit()


@pytest.fixture
def user(db) -> User:
    from app.services.auth_service import register

    return register(db, "trader@test.dev", "password123", "Trader")


@pytest.fixture
def stock(db) -> Stock:
    s = make_stock(db, "RELIANCE")
    set_prices(db, s, [(date(2026, 11, 26), "1000"), (date(2026, 11, 27), "1250")])
    return s
