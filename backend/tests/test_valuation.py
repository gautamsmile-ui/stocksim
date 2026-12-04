"""Portfolio valuation: value = available points + sum(quantity x latest close)."""
from datetime import date
from decimal import Decimal

from app.services import portfolio_service as svc
from tests.conftest import make_stock, set_prices


def test_valuation_after_price_moves(db, user, stock):
    other = make_stock(db, "AAPL", exchange=__import__("app.models", fromlist=["Exchange"]).Exchange.NASDAQ)
    set_prices(db, other, [(date(2026, 11, 26), "200"), (date(2026, 11, 27), "210")])

    svc.buy(db, user, stock.id, quantity=Decimal("20"))  # 25,000
    svc.buy(db, user, other.id, quantity=Decimal("50"))  # 10,500
    set_prices(db, stock, [(date(2026, 11, 30), "1300")])  # +50/share
    set_prices(db, other, [(date(2026, 11, 30), "200")])  # -10/share

    p = svc.get_active_portfolio(db, user)
    d = svc.portfolio_detail(db, p)
    assert d.available_points == Decimal("64500")
    assert d.invested_points == Decimal("35500")
    assert d.holdings_value_points == Decimal("26000") + Decimal("10000")
    assert d.total_value_points == Decimal("64500") + Decimal("36000")
    assert d.unrealized_pnl_points == Decimal("500")
    assert d.realized_pnl_points == Decimal("0")
    assert d.total_return_points == Decimal("500")
    assert d.total_return_percent == Decimal("0.50")
    assert d.day_change_points == Decimal("20") * 50 + Decimal("50") * -10  # 1000 - 500
    by_symbol = {h.symbol: h for h in d.holdings}
    assert by_symbol["RELIANCE"].unrealized_pnl_points == Decimal("1000")
    assert by_symbol["AAPL"].unrealized_pnl_points == Decimal("-500")
    assert sum(h.allocation_percent for h in d.holdings) == Decimal("100.00")


def test_realized_and_unrealized_are_separate(db, user, stock):
    svc.buy(db, user, stock.id, quantity=Decimal("10"))
    set_prices(db, stock, [(date(2026, 11, 30), "1500")])
    svc.sell(db, user, stock.id, quantity=Decimal("4"))  # realized 4*250 = 1000
    d = svc.portfolio_detail(db, svc.get_active_portfolio(db, user))
    assert d.realized_pnl_points == Decimal("1000")
    assert d.unrealized_pnl_points == Decimal("1500")  # 6*250
    assert d.total_return_points == Decimal("2500")


def test_empty_portfolio(db, user):
    d = svc.portfolio_detail(db, svc.get_active_portfolio(db, user))
    assert d.total_value_points == Decimal("100000") and d.holdings == []
