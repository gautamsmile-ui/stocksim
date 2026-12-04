"""Pricing / snapshot calculations."""
from datetime import date
from decimal import Decimal

from app.models import DailyMarketSnapshot
from app.services.portfolio_service import pct, q_points
from tests.conftest import make_stock, set_prices


def test_rounding_helpers():
    assert q_points(Decimal("1.23455")) == Decimal("1.2346")
    assert q_points(Decimal("1.23454")) == Decimal("1.2345")
    assert pct(Decimal("25"), Decimal("1000")) == Decimal("2.50")
    assert pct(Decimal("1"), Decimal("0")) is None


def test_snapshot_daily_change(db):
    s = make_stock(db, "INFY")
    set_prices(db, s, [(date(2026, 11, 26), "1500.00"), (date(2026, 11, 27), "1530.00")])
    snap = db.query(DailyMarketSnapshot).filter_by(stock_id=s.id).one()
    assert snap.snapshot_date == date(2026, 11, 27)
    assert snap.latest_close == Decimal("1530.00")
    assert snap.previous_close == Decimal("1500.00")
    assert snap.change_points == Decimal("30.0000")
    assert snap.change_percent == Decimal("2.0000")


def test_snapshot_first_day_has_no_change(db):
    s = make_stock(db, "NEWLIST")
    set_prices(db, s, [(date(2026, 11, 27), "100")])
    snap = db.query(DailyMarketSnapshot).filter_by(stock_id=s.id).one()
    assert snap.previous_close is None and snap.change_percent is None


def test_snapshot_negative_change(db):
    s = make_stock(db, "TCS")
    set_prices(db, s, [(date(2026, 11, 26), "4000"), (date(2026, 11, 27), "3900")])
    snap = db.query(DailyMarketSnapshot).filter_by(stock_id=s.id).one()
    assert snap.change_points == Decimal("-100.0000")
    assert snap.change_percent == Decimal("-2.5000")
