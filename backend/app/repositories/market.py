"""Read-side queries for stocks, prices and snapshots."""
from __future__ import annotations

from datetime import date

from sqlalchemy import Select, func, or_, select
from sqlalchemy.orm import Session, aliased

from app.models import US_EXCHANGES, DailyMarketSnapshot, Exchange, Stock, StockPrice


def latest_snapshot_subquery():
    """(stock_id, max snapshot_date) per stock."""
    return (
        select(DailyMarketSnapshot.stock_id, func.max(DailyMarketSnapshot.snapshot_date).label("max_date"))
        .group_by(DailyMarketSnapshot.stock_id)
        .subquery()
    )


def stocks_with_latest_query():
    """Returns (query selecting (Stock, latest snapshot | None), snapshot alias)."""
    latest = latest_snapshot_subquery()
    snap = aliased(DailyMarketSnapshot)
    return (
        select(Stock, snap)
        .outerjoin(latest, latest.c.stock_id == Stock.id)
        .outerjoin(snap, (snap.stock_id == Stock.id) & (snap.snapshot_date == latest.c.max_date))
    ), snap


def apply_filters(q: Select, *, search: str | None, market: str | None, exchange: str | None, sector: str | None, active_only: bool = True) -> Select:
    if active_only:
        q = q.where(Stock.is_active.is_(True))
    if search:
        like = f"%{search.strip()}%"
        q = q.where(or_(Stock.symbol.ilike(like), Stock.company_name.ilike(like)))
    if market == "IN":
        q = q.where(Stock.exchange == Exchange.NSE)
    elif market == "US":
        q = q.where(Stock.exchange.in_(US_EXCHANGES))
    elif market == "INDEX":
        q = q.where(Stock.exchange == Exchange.INDEX)
    if exchange:
        q = q.where(Stock.exchange == Exchange(exchange))
    if sector:
        q = q.where(Stock.sector == sector)
    return q


def latest_snapshots(db: Session, stock_ids: list[int]) -> dict[int, DailyMarketSnapshot]:
    if not stock_ids:
        return {}
    latest = latest_snapshot_subquery()
    rows = db.execute(
        select(DailyMarketSnapshot)
        .join(
            latest,
            (latest.c.stock_id == DailyMarketSnapshot.stock_id)
            & (latest.c.max_date == DailyMarketSnapshot.snapshot_date),
        )
        .where(DailyMarketSnapshot.stock_id.in_(stock_ids))
    ).scalars()
    return {s.stock_id: s for s in rows}


def latest_snapshot(db: Session, stock_id: int) -> DailyMarketSnapshot | None:
    return db.execute(
        select(DailyMarketSnapshot)
        .where(DailyMarketSnapshot.stock_id == stock_id)
        .order_by(DailyMarketSnapshot.snapshot_date.desc())
        .limit(1)
    ).scalar_one_or_none()


def price_history(db: Session, stock_id: int, since: date | None) -> list[StockPrice]:
    q = select(StockPrice).where(StockPrice.stock_id == stock_id)
    if since:
        q = q.where(StockPrice.trade_date >= since)
    return list(db.execute(q.order_by(StockPrice.trade_date)).scalars())


def sectors(db: Session) -> list[str]:
    return [
        s
        for (s,) in db.execute(
            select(Stock.sector).where(Stock.is_active.is_(True), Stock.sector.is_not(None)).distinct().order_by(Stock.sector)
        )
    ]
