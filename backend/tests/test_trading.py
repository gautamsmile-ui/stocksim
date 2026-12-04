"""Order placement and accounting rules."""
from datetime import date
from decimal import Decimal

import pytest

from app.errors import InsufficientFunds, InsufficientShares, PriceUnavailable, DomainError
from app.models import Holding, Portfolio, Transaction, TransactionType
from app.services import portfolio_service as svc
from tests.conftest import make_stock, set_prices


def holding(db, user, stock):
    p = svc.get_active_portfolio(db, user)
    return db.query(Holding).filter_by(portfolio_id=p.id, stock_id=stock.id).one_or_none()


def test_new_user_starts_with_100k(db, user):
    p = svc.get_active_portfolio(db, user)
    assert p.starting_points == Decimal("100000") and p.current_points == Decimal("100000")


def test_buy_by_amount_uses_latest_close_and_data_date(db, user, stock):
    txn = svc.buy(db, user, stock.id, amount_points=Decimal("10000"))
    assert txn.transaction_type == TransactionType.BUY
    assert txn.price_points_per_share == Decimal("1250")
    assert txn.data_date == date(2026, 11, 27)  # trading date of the close, not click time
    assert txn.quantity == Decimal("8")
    assert txn.total_points == Decimal("10000")
    assert txn.points_balance_after == Decimal("90000")
    h = holding(db, user, stock)
    assert h.quantity == Decimal("8") and h.average_cost_points == Decimal("1250")


def test_buy_by_amount_fractional_rounds_quantity_down(db, user):
    s = make_stock(db, "ODD")
    set_prices(db, s, [(date(2026, 11, 27), "333.33")])
    txn = svc.buy(db, user, s.id, amount_points=Decimal("1000"))
    assert txn.quantity == Decimal("3.00003000")
    assert txn.total_points <= Decimal("1000")
    assert txn.total_points == (txn.quantity * Decimal("333.33")).quantize(Decimal("0.0001"))


def test_buy_by_quantity(db, user, stock):
    txn = svc.buy(db, user, stock.id, quantity=Decimal("2.5"))
    assert txn.total_points == Decimal("3125")


def test_cannot_buy_more_than_balance(db, user, stock):
    with pytest.raises(InsufficientFunds):
        svc.buy(db, user, stock.id, amount_points=Decimal("100000.0001"))
    with pytest.raises(InsufficientFunds):
        svc.buy(db, user, stock.id, quantity=Decimal("81"))  # 101,250 points
    assert svc.get_active_portfolio(db, user).current_points == Decimal("100000")
    assert db.query(Transaction).count() == 0


def test_can_spend_entire_balance(db, user, stock):
    svc.buy(db, user, stock.id, amount_points=Decimal("100000"))
    assert svc.get_active_portfolio(db, user).current_points == Decimal("0")


def test_buy_without_price_fails(db, user):
    s = make_stock(db, "NOPRICE")
    with pytest.raises(PriceUnavailable):
        svc.buy(db, user, s.id, amount_points=Decimal("100"))


def test_buy_inactive_stock_fails(db, user, stock):
    stock.is_active = False
    db.commit()
    with pytest.raises(DomainError):
        svc.buy(db, user, stock.id, amount_points=Decimal("100"))


def test_weighted_average_cost(db, user, stock):
    svc.buy(db, user, stock.id, quantity=Decimal("10"))  # 10 @ 1250
    set_prices(db, stock, [(date(2026, 11, 30), "1500")])
    svc.buy(db, user, stock.id, quantity=Decimal("30"))  # 30 @ 1500
    h = holding(db, user, stock)
    assert h.quantity == Decimal("40")
    # (10*1250 + 30*1500) / 40 = 1437.5
    assert h.average_cost_points == Decimal("1437.5")


def test_partial_and_full_sell_with_realized_pnl(db, user, stock):
    svc.buy(db, user, stock.id, quantity=Decimal("10"))  # cost 12,500
    set_prices(db, stock, [(date(2026, 11, 30), "1400")])
    t1 = svc.sell(db, user, stock.id, quantity=Decimal("4"))
    assert t1.total_points == Decimal("5600")
    assert t1.realized_pnl_points == Decimal("600")  # 4 * (1400 - 1250)
    assert holding(db, user, stock).quantity == Decimal("6")
    assert holding(db, user, stock).average_cost_points == Decimal("1250")  # unchanged by sells

    t2 = svc.sell(db, user, stock.id, sell_all=True)
    assert t2.quantity == Decimal("6") and t2.realized_pnl_points == Decimal("900")
    assert holding(db, user, stock) is None
    p = svc.get_active_portfolio(db, user)
    assert p.current_points == Decimal("100000") - Decimal("12500") + Decimal("5600") + Decimal("8400")
    assert svc.realized_pnl(db, p.id) == Decimal("1500")


def test_sell_by_amount(db, user, stock):
    svc.buy(db, user, stock.id, quantity=Decimal("10"))
    t = svc.sell(db, user, stock.id, amount_points=Decimal("2500"))
    assert t.quantity == Decimal("2") and t.total_points == Decimal("2500")


def test_cannot_sell_more_than_owned(db, user, stock):
    svc.buy(db, user, stock.id, quantity=Decimal("3"))
    with pytest.raises(InsufficientShares):
        svc.sell(db, user, stock.id, quantity=Decimal("3.00000001"))
    with pytest.raises(InsufficientShares):
        svc.sell(db, user, stock.id, amount_points=Decimal("5000"))


def test_cannot_sell_unowned(db, user, stock):
    with pytest.raises(InsufficientShares):
        svc.sell(db, user, stock.id, quantity=Decimal("1"))


def test_transactions_are_append_only_and_reset_archives(db, user, stock):
    svc.buy(db, user, stock.id, quantity=Decimal("1"))
    svc.sell(db, user, stock.id, quantity=Decimal("1"))
    old = svc.get_active_portfolio(db, user)
    snapshot = [(t.id, t.total_points, t.points_balance_after) for t in db.query(Transaction).order_by(Transaction.id)]

    new = svc.reset_portfolio(db, user)
    assert new.id != old.id and new.current_points == Decimal("100000")
    db.refresh(old)
    assert old.is_active is False and old.archived_at is not None
    # Old transactions are untouched.
    after = [(t.id, t.total_points, t.points_balance_after) for t in db.query(Transaction).order_by(Transaction.id)]
    assert after == snapshot
    assert svc.list_transactions(db, new).total == 0
    assert db.query(Portfolio).filter_by(user_id=user.id, is_active=True).count() == 1


def test_commission_is_applied(db, user, stock, settings, monkeypatch):
    monkeypatch.setattr(settings, "commission_points", Decimal("10"))
    t = svc.buy(db, user, stock.id, quantity=Decimal("2"))
    assert t.total_points == Decimal("2510")
    assert holding(db, user, stock).average_cost_points == Decimal("1255")
    s = svc.sell(db, user, stock.id, quantity=Decimal("2"))
    assert s.total_points == Decimal("2490")
    assert s.realized_pnl_points == Decimal("-20")
