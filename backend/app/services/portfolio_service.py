"""Portfolio accounting: orders, valuation, history, reset.

Rules
-----
* Execution price = the stock's latest available daily close (the trading date of
  that close is stored as ``data_date``), never an intraday price.
* BUY debits quantity x price (+ commission); SELL credits quantity x price (- commission).
* Average cost uses the weighted-average method; commission on buys is part of cost.
* Realized P/L on a SELL = net proceeds - quantity x average cost.
* Portfolio value = available points + sum(quantity x latest close).
* Transactions are append-only. A reset archives the portfolio and opens a new one.
"""
from __future__ import annotations

import math
from datetime import datetime, timezone
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session, joinedload

from app.config import get_settings
from app.errors import InsufficientFunds, InsufficientShares, NotFoundError, PriceUnavailable, DomainError
from app.models import Holding, Portfolio, Stock, Transaction, TransactionType, User
from app.repositories import market as market_repo
from app.schemas import HoldingOut, Page, PortfolioDetail, PortfolioSummary, TransactionOut

POINTS_Q = Decimal("0.0001")
QTY_Q = Decimal("0.00000001")
COST_Q = Decimal("0.00000001")
PCT_Q = Decimal("0.01")
ZERO = Decimal("0")


def q_points(x: Decimal) -> Decimal:
    return x.quantize(POINTS_Q, rounding=ROUND_HALF_UP)


def pct(numer: Decimal, denom: Decimal) -> Decimal | None:
    if denom == 0:
        return None
    return (numer / denom * 100).quantize(PCT_Q, rounding=ROUND_HALF_UP)


# ------------------------------------------------------------------ portfolio lifecycle
def create_portfolio(db: Session, user: User, name: str = "My Portfolio") -> Portfolio:
    start = q_points(get_settings().starting_points)
    p = Portfolio(user_id=user.id, name=name, starting_points=start, current_points=start, is_active=True)
    db.add(p)
    db.flush()
    return p


def get_active_portfolio(db: Session, user: User, for_update: bool = False) -> Portfolio:
    q = select(Portfolio).where(Portfolio.user_id == user.id, Portfolio.is_active.is_(True))
    if for_update:
        q = q.with_for_update()
    p = db.execute(q).scalar_one_or_none()
    if p is None:
        p = create_portfolio(db, user)
        db.commit()
    return p


def reset_portfolio(db: Session, user: User) -> Portfolio:
    old = get_active_portfolio(db, user, for_update=True)
    old.is_active = False
    old.archived_at = datetime.now(timezone.utc)
    db.flush()
    new = create_portfolio(db, user, name=old.name)
    db.commit()
    return new


# ------------------------------------------------------------------ orders
def _execution_price(db: Session, stock: Stock):
    if not stock.is_active:
        raise DomainError(f"{stock.symbol} is not currently tradable")
    snap = market_repo.latest_snapshot(db, stock.id)
    if snap is None:
        raise PriceUnavailable(f"No end-of-day price is available yet for {stock.symbol}")
    return snap.latest_close, snap.snapshot_date


def _load_stock(db: Session, stock_id: int) -> Stock:
    stock = db.get(Stock, stock_id)
    if stock is None:
        raise NotFoundError("Stock not found")
    return stock


def buy(
    db: Session,
    user: User,
    stock_id: int,
    amount_points: Decimal | None = None,
    quantity: Decimal | None = None,
) -> Transaction:
    commission = get_settings().commission_points
    portfolio = get_active_portfolio(db, user, for_update=True)
    stock = _load_stock(db, stock_id)
    price, data_date = _execution_price(db, stock)

    if amount_points is not None:
        budget = q_points(amount_points) - commission
        if budget <= 0:
            raise DomainError("Investment amount must exceed the commission")
        quantity = (budget / price).quantize(QTY_Q, rounding=ROUND_DOWN)
    assert quantity is not None
    quantity = quantity.quantize(QTY_Q, rounding=ROUND_DOWN)
    if quantity <= 0:
        raise DomainError("Amount is too small to buy any quantity at the current price")

    gross = q_points(quantity * price)
    total_cost = gross + commission
    if total_cost > portfolio.current_points:
        raise InsufficientFunds(
            f"Insufficient points: order needs {total_cost} but only {portfolio.current_points} are available"
        )

    holding = db.execute(
        select(Holding).where(Holding.portfolio_id == portfolio.id, Holding.stock_id == stock.id).with_for_update()
    ).scalar_one_or_none()
    if holding is None:
        holding = Holding(portfolio_id=portfolio.id, stock_id=stock.id, quantity=ZERO, average_cost_points=ZERO)
        db.add(holding)
    new_qty = holding.quantity + quantity
    new_cost = holding.quantity * holding.average_cost_points + total_cost
    if holding.quantity == 0 or holding.adjusted_through is None or holding.adjusted_through < data_date:
        holding.adjusted_through = data_date
    holding.quantity = new_qty
    holding.average_cost_points = (new_cost / new_qty).quantize(COST_Q, rounding=ROUND_HALF_UP)
    holding.updated_at = datetime.now(timezone.utc)

    portfolio.current_points = portfolio.current_points - total_cost
    txn = Transaction(
        portfolio_id=portfolio.id,
        stock_id=stock.id,
        transaction_type=TransactionType.BUY,
        quantity=quantity,
        price_points_per_share=price,
        total_points=total_cost,
        commission_points=commission,
        points_balance_after=portfolio.current_points,
        realized_pnl_points=None,
        data_date=data_date,
    )
    db.add(txn)
    db.commit()
    return txn


def sell(
    db: Session,
    user: User,
    stock_id: int,
    quantity: Decimal | None = None,
    amount_points: Decimal | None = None,
    sell_all: bool = False,
) -> Transaction:
    commission = get_settings().commission_points
    portfolio = get_active_portfolio(db, user, for_update=True)
    stock = _load_stock(db, stock_id)
    holding = db.execute(
        select(Holding).where(Holding.portfolio_id == portfolio.id, Holding.stock_id == stock.id).with_for_update()
    ).scalar_one_or_none()
    if holding is None or holding.quantity <= 0:
        raise InsufficientShares(f"You do not own any {stock.symbol}")
    snap = market_repo.latest_snapshot(db, stock.id)
    if snap is None:
        raise PriceUnavailable(f"No end-of-day price is available for {stock.symbol}")
    price, data_date = snap.latest_close, snap.snapshot_date  # selling is allowed even if delisted/inactive

    if sell_all:
        quantity = holding.quantity
    elif amount_points is not None:
        quantity = ((q_points(amount_points) + commission) / price).quantize(QTY_Q, rounding=ROUND_DOWN)
        if quantity > holding.quantity:
            raise InsufficientShares(
                f"Amount exceeds your position value ({q_points(holding.quantity * price)} points)"
            )
    assert quantity is not None
    quantity = quantity.quantize(QTY_Q, rounding=ROUND_DOWN)
    if quantity <= 0:
        raise DomainError("Quantity must be positive")
    if quantity > holding.quantity:
        raise InsufficientShares(f"Cannot sell {quantity} shares; you own {holding.quantity}")

    gross = q_points(quantity * price)
    proceeds = gross - commission
    if proceeds < 0:
        raise DomainError("Sale proceeds would not cover the commission")
    cost_removed = q_points(quantity * holding.average_cost_points)
    realized = proceeds - cost_removed

    holding.quantity = holding.quantity - quantity
    holding.updated_at = datetime.now(timezone.utc)
    if holding.quantity == 0:
        db.delete(holding)

    portfolio.current_points = portfolio.current_points + proceeds
    txn = Transaction(
        portfolio_id=portfolio.id,
        stock_id=stock.id,
        transaction_type=TransactionType.SELL,
        quantity=quantity,
        price_points_per_share=price,
        total_points=proceeds,
        commission_points=commission,
        points_balance_after=portfolio.current_points,
        realized_pnl_points=realized,
        data_date=data_date,
    )
    db.add(txn)
    db.commit()
    return txn


# ------------------------------------------------------------------ valuation
def _holdings_out(db: Session, portfolio: Portfolio) -> list[HoldingOut]:
    holdings = list(
        db.execute(
            select(Holding)
            .options(joinedload(Holding.stock))
            .where(Holding.portfolio_id == portfolio.id, Holding.quantity > 0)
        ).scalars()
    )
    snaps = market_repo.latest_snapshots(db, [h.stock_id for h in holdings])
    rows = []
    for h in holdings:
        snap = snaps.get(h.stock_id)
        cost = q_points(h.quantity * h.average_cost_points)
        # With no price yet, value the position at cost.
        value = q_points(h.quantity * snap.latest_close) if snap else cost
        day = q_points(h.quantity * snap.change_points) if snap and snap.change_points is not None else ZERO
        rows.append(
            HoldingOut(
                stock_id=h.stock_id,
                symbol=h.stock.symbol,
                exchange=h.stock.exchange.value,
                company_name=h.stock.company_name,
                sector=h.stock.sector,
                quantity=h.quantity,
                average_cost_points=h.average_cost_points,
                cost_basis_points=cost,
                latest_close=snap.latest_close if snap else None,
                price_date=snap.snapshot_date if snap else None,
                market_value_points=value,
                unrealized_pnl_points=value - cost,
                unrealized_pnl_percent=pct(value - cost, cost),
                day_change_points=day,
                allocation_percent=ZERO,
            )
        )
    total_value = sum((r.market_value_points for r in rows), ZERO)
    for r in rows:
        r.allocation_percent = pct(r.market_value_points, total_value) or ZERO
    rows.sort(key=lambda r: r.market_value_points, reverse=True)
    return rows


def realized_pnl(db: Session, portfolio_id: int) -> Decimal:
    v = db.execute(
        select(func.coalesce(func.sum(Transaction.realized_pnl_points), 0)).where(Transaction.portfolio_id == portfolio_id)
    ).scalar_one()
    return q_points(Decimal(v))


def summarize(db: Session, portfolio: Portfolio, holdings: list[HoldingOut] | None = None) -> PortfolioSummary:
    holdings = holdings if holdings is not None else _holdings_out(db, portfolio)
    holdings_value = sum((h.market_value_points for h in holdings), ZERO)
    invested = sum((h.cost_basis_points for h in holdings), ZERO)
    day_change = sum((h.day_change_points for h in holdings), ZERO)
    total_value = portfolio.current_points + holdings_value
    total_return = total_value - portfolio.starting_points
    return PortfolioSummary(
        portfolio_id=portfolio.id,
        name=portfolio.name,
        starting_points=portfolio.starting_points,
        available_points=portfolio.current_points,
        invested_points=invested,
        holdings_value_points=holdings_value,
        total_value_points=total_value,
        unrealized_pnl_points=holdings_value - invested,
        realized_pnl_points=realized_pnl(db, portfolio.id),
        total_return_points=total_return,
        total_return_percent=pct(total_return, portfolio.starting_points) or ZERO,
        day_change_points=day_change,
        day_change_percent=pct(day_change, total_value - day_change),
        created_at=portfolio.created_at,
    )


def portfolio_detail(db: Session, portfolio: Portfolio) -> PortfolioDetail:
    holdings = _holdings_out(db, portfolio)
    return PortfolioDetail(**summarize(db, portfolio, holdings).model_dump(), holdings=holdings)


# ------------------------------------------------------------------ history
def txn_out(t: Transaction) -> TransactionOut:
    return TransactionOut(
        id=t.id,
        stock_id=t.stock_id,
        symbol=t.stock.symbol,
        exchange=t.stock.exchange.value,
        company_name=t.stock.company_name,
        transaction_type=t.transaction_type.value,
        quantity=t.quantity,
        price_points_per_share=t.price_points_per_share,
        total_points=t.total_points,
        commission_points=t.commission_points,
        points_balance_after=t.points_balance_after,
        realized_pnl_points=t.realized_pnl_points,
        executed_at=t.executed_at,
        data_date=t.data_date,
    )


def list_transactions(
    db: Session,
    portfolio: Portfolio,
    page: int = 1,
    page_size: int = 25,
    txn_type: str | None = None,
    stock_id: int | None = None,
) -> Page[TransactionOut]:
    base = select(Transaction).where(Transaction.portfolio_id == portfolio.id)
    if txn_type:
        base = base.where(Transaction.transaction_type == TransactionType(txn_type.upper()))
    if stock_id:
        base = base.where(Transaction.stock_id == stock_id)
    total = db.execute(select(func.count()).select_from(base.subquery())).scalar_one()
    rows = db.execute(
        base.options(joinedload(Transaction.stock))
        .order_by(Transaction.executed_at.desc(), Transaction.id.desc())
        .offset((page - 1) * page_size)
        .limit(page_size)
    ).scalars()
    return Page[TransactionOut](
        items=[txn_out(t) for t in rows],
        total=total,
        page=page,
        page_size=page_size,
        pages=max(1, math.ceil(total / page_size)),
    )


def holding_for(db: Session, portfolio: Portfolio, stock_id: int) -> HoldingOut | None:
    return next((h for h in _holdings_out(db, portfolio) if h.stock_id == stock_id), None)


def archived_portfolios(db: Session, user: User) -> list[PortfolioSummary]:
    ps = db.execute(
        select(Portfolio).where(Portfolio.user_id == user.id, Portfolio.is_active.is_(False)).order_by(Portfolio.archived_at.desc())
    ).scalars()
    return [summarize(db, p) for p in ps]
