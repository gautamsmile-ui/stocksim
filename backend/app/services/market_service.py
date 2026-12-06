"""Market data read services: listing, quotes, history, movers."""
from __future__ import annotations

import math
from datetime import date, timedelta

from sqlalchemy import func, nulls_last, select
from sqlalchemy.orm import Session

from app.config import get_settings
from app.errors import NotFoundError
from app.ingestion.corporate_actions import actions_for, adjust_bars
from app.models import DailyMarketSnapshot, Exchange, Stock
from app.repositories import market as repo
from app.schemas import (
    MarketDataStatus,
    MarketStatus,
    Page,
    PricePoint,
    QuoteOut,
    StockHistory,
    StockWithQuote,
)

RANGES = {"1D": 5, "1W": 7, "1M": 31, "3M": 92, "6M": 183, "1Y": 366, "3Y": 3 * 366, "5Y": 5 * 366, "ALL": None}
SORTS = {"symbol", "name", "change_percent", "-change_percent", "price", "-price"}


def quote_from(snap: DailyMarketSnapshot | None) -> QuoteOut:
    if snap is None:
        return QuoteOut()
    return QuoteOut(
        snapshot_date=snap.snapshot_date,
        latest_close=snap.latest_close,
        previous_close=snap.previous_close,
        change_points=snap.change_points,
        change_percent=snap.change_percent,
    )


def to_stock_with_quote(stock: Stock, snap: DailyMarketSnapshot | None) -> StockWithQuote:
    return StockWithQuote(
        id=stock.id,
        symbol=stock.symbol,
        exchange=stock.exchange.value,
        company_name=stock.company_name,
        currency=stock.currency,
        sector=stock.sector,
        isin=stock.isin,
        is_active=stock.is_active,
        market=stock.market,
        quote=quote_from(snap),
    )


def list_stocks(
    db: Session,
    *,
    search: str | None = None,
    market: str | None = None,
    exchange: str | None = None,
    sector: str | None = None,
    sort: str = "symbol",
    page: int = 1,
    page_size: int = 50,
) -> Page[StockWithQuote]:
    q, snap = repo.stocks_with_latest_query()
    q = repo.apply_filters(q, search=search, market=market, exchange=exchange, sector=sector)
    total = db.execute(select(func.count()).select_from(q.with_only_columns(Stock.id).subquery())).scalar_one()
    order = {
        "symbol": Stock.symbol.asc(),
        "name": Stock.company_name.asc(),
        "change_percent": nulls_last(snap.change_percent.asc()),
        "-change_percent": nulls_last(snap.change_percent.desc()),
        "price": nulls_last(snap.latest_close.asc()),
        "-price": nulls_last(snap.latest_close.desc()),
    }.get(sort, Stock.symbol.asc())
    rows = db.execute(q.order_by(order, Stock.id).offset((page - 1) * page_size).limit(page_size)).all()
    return Page[StockWithQuote](
        items=[to_stock_with_quote(s, sn) for s, sn in rows],
        total=total,
        page=page,
        page_size=page_size,
        pages=max(1, math.ceil(total / page_size)),
    )


def movers(db: Session, limit: int = 5, market: str | None = None) -> tuple[list[StockWithQuote], list[StockWithQuote]]:
    """Top gainers / losers on each stock's latest trading day."""
    q, snap = repo.stocks_with_latest_query()
    q = repo.apply_filters(q, search=None, market=market, exchange=None, sector=None).where(snap.change_percent.is_not(None))
    gainers = db.execute(q.where(snap.change_percent > 0).order_by(snap.change_percent.desc()).limit(limit)).all()
    losers = db.execute(q.where(snap.change_percent < 0).order_by(snap.change_percent.asc()).limit(limit)).all()
    return [to_stock_with_quote(s, sn) for s, sn in gainers], [to_stock_with_quote(s, sn) for s, sn in losers]


def get_stock(db: Session, exchange: str, symbol: str) -> Stock:
    try:
        ex = Exchange(exchange.upper())
    except ValueError as exc:
        raise NotFoundError(f"Unknown exchange {exchange}") from exc
    stock = db.execute(select(Stock).where(Stock.exchange == ex, Stock.symbol == symbol.upper())).scalar_one_or_none()
    if stock is None:
        raise NotFoundError(f"Stock {exchange}:{symbol} not found")
    return stock


def stock_detail(db: Session, stock: Stock) -> StockWithQuote:
    return to_stock_with_quote(stock, repo.latest_snapshot(db, stock.id))


def stock_history(db: Session, stock: Stock, range_: str = "1Y") -> StockHistory:
    range_ = range_.upper()
    if range_ not in RANGES:
        range_ = "1Y"
    days = RANGES[range_]
    snap = repo.latest_snapshot(db, stock.id)
    anchor = snap.snapshot_date if snap else date.today()
    since = anchor - timedelta(days=days) if days else None
    prices = repo.price_history(db, stock.id, since)
    if range_ == "1D":
        prices = prices[-2:]  # this API has daily closes only: previous close -> latest close
    # Back-adjust NSE prices for splits and bonuses so long ranges compare like with like.
    # (Yahoo prices for U.S. stocks arrive already adjusted.)
    bars = adjust_bars(prices, actions_for(db, stock.id) if stock.exchange == Exchange.NSE else [])
    return StockHistory(
        stock_id=stock.id,
        range=range_,
        source=prices[-1].source if prices else None,
        points=[PricePoint(trade_date=b.d, open=b.o, high=b.h, low=b.l, close=b.c, volume=b.v) for b in bars],
    )


def market_status(db: Session) -> MarketStatus:
    out = []
    for mkt, exchanges in (("IN", (Exchange.NSE,)), ("US", repo.US_EXCHANGES), ("INDEX", (Exchange.INDEX,))):
        active = db.execute(
            select(func.count(Stock.id)).where(Stock.is_active.is_(True), Stock.exchange.in_(exchanges))
        ).scalar_one()
        latest, with_data = db.execute(
            select(func.max(DailyMarketSnapshot.snapshot_date), func.count(func.distinct(DailyMarketSnapshot.stock_id)))
            .join(Stock, Stock.id == DailyMarketSnapshot.stock_id)
            .where(Stock.is_active.is_(True), Stock.exchange.in_(exchanges))
        ).one()
        out.append(MarketDataStatus(market=mkt, latest_trade_date=latest, stocks_with_data=with_data, active_stocks=active))
    return MarketStatus(data_mode=get_settings().market_data_mode, markets=out)
