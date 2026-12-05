"""SQLAlchemy ORM models.

All money-like values (points, prices) and quantities use NUMERIC columns and
``decimal.Decimal`` in Python. Floats are never used for accounting.
"""
from __future__ import annotations

import enum
from datetime import date, datetime, timezone
from decimal import Decimal

from sqlalchemy import (
    JSON,
    BigInteger,
    Boolean,
    CheckConstraint,
    Date,
    DateTime,
    Enum,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
)
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base

# Precision choices
POINTS = Numeric(20, 4)  # balances, totals, P/L
PRICE = Numeric(20, 4)  # per-share prices (in points == native currency units)
QTY = Numeric(24, 8)  # fractional share quantities
COST = Numeric(24, 8)  # weighted-average cost basis per share (extra precision)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


class Exchange(str, enum.Enum):
    NSE = "NSE"
    NASDAQ = "NASDAQ"
    NYSE = "NYSE"
    PRIVATE = "PRIVATE"  # legacy: unlisted companies (no longer offered; kept for old data)
    INDEX = "INDEX"  # market indexes (NIFTY 50, SENSEX, NASDAQ...), tradable like an index fund


US_EXCHANGES = (Exchange.NASDAQ, Exchange.NYSE)


class TransactionType(str, enum.Enum):
    BUY = "BUY"
    SELL = "SELL"


class User(Base):
    __tablename__ = "users"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    email: Mapped[str] = mapped_column(String(255), unique=True, index=True)
    password_hash: Mapped[str] = mapped_column(String(255))
    display_name: Mapped[str] = mapped_column(String(100))
    is_admin: Mapped[bool] = mapped_column(Boolean, default=False, server_default="false")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    portfolios: Mapped[list[Portfolio]] = relationship(back_populates="user")


class Portfolio(Base):
    __tablename__ = "portfolios"
    __table_args__ = (CheckConstraint("current_points >= 0", name="ck_portfolio_points_nonneg"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), index=True)
    name: Mapped[str] = mapped_column(String(100), default="My Portfolio")
    starting_points: Mapped[Decimal] = mapped_column(POINTS)
    current_points: Mapped[Decimal] = mapped_column(POINTS)
    # A reset archives the portfolio (is_active=False) and creates a new one, so the
    # transaction history of the old portfolio remains intact and immutable.
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    archived_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    user: Mapped[User] = relationship(back_populates="portfolios")
    holdings: Mapped[list[Holding]] = relationship(back_populates="portfolio")


class Stock(Base):
    __tablename__ = "stocks"
    __table_args__ = (UniqueConstraint("exchange", "symbol", name="uq_stock_exchange_symbol"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    symbol: Mapped[str] = mapped_column(String(32), index=True)
    exchange: Mapped[Exchange] = mapped_column(Enum(Exchange, name="exchange_enum"))
    company_name: Mapped[str] = mapped_column(String(255))
    currency: Mapped[str] = mapped_column(String(3))
    sector: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # Exchange-specific identifiers. ISIN is learned from the NSE bhavcopy and lets the
    # ingester follow symbol renames. provider_symbol overrides the symbol sent to a
    # data vendor (e.g. "BRK-B" for "BRK.B").
    isin: Mapped[str | None] = mapped_column(String(12), nullable=True, index=True)
    provider_symbol: Mapped[str | None] = mapped_column(String(100), nullable=True)
    # Used only by the simulated-price generator: the approximate price level the
    # simulation is anchored to, and the typical daily volatility (e.g. 0.02 = 2%).
    reference_price: Mapped[Decimal | None] = mapped_column(PRICE, nullable=True)
    sim_volatility: Mapped[Decimal | None] = mapped_column(Numeric(6, 4), nullable=True)
    is_active: Mapped[bool] = mapped_column(Boolean, default=True, server_default="true")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)

    @property
    def market(self) -> str:
        if self.exchange == Exchange.NSE:
            return "IN"
        if self.exchange == Exchange.INDEX:
            return "IN" if self.currency == "INR" else "INTL"
        return "US"


class Holding(Base):
    __tablename__ = "holdings"
    __table_args__ = (
        UniqueConstraint("portfolio_id", "stock_id", name="uq_holding_portfolio_stock"),
        CheckConstraint("quantity >= 0", name="ck_holding_qty_nonneg"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    portfolio_id: Mapped[int] = mapped_column(ForeignKey("portfolios.id", ondelete="CASCADE"), index=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.id"), index=True)
    quantity: Mapped[Decimal] = mapped_column(QTY)
    average_cost_points: Mapped[Decimal] = mapped_column(COST)
    # Latest price date this position reflects. Corporate actions (splits, bonuses,
    # demergers) with a later ex-date rescale quantity and average cost.
    adjusted_through: Mapped[date | None] = mapped_column(Date, nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    portfolio: Mapped[Portfolio] = relationship(back_populates="holdings")
    stock: Mapped[Stock] = relationship()


class Transaction(Base):
    """Immutable ledger entry. Rows are only ever inserted, never updated."""

    __tablename__ = "transactions"
    __table_args__ = (
        CheckConstraint("quantity > 0", name="ck_txn_qty_pos"),
        Index("ix_txn_portfolio_executed", "portfolio_id", "executed_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    portfolio_id: Mapped[int] = mapped_column(ForeignKey("portfolios.id", ondelete="CASCADE"), index=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.id"), index=True)
    transaction_type: Mapped[TransactionType] = mapped_column(Enum(TransactionType, name="transaction_type_enum"))
    quantity: Mapped[Decimal] = mapped_column(QTY)
    price_points_per_share: Mapped[Decimal] = mapped_column(PRICE)
    total_points: Mapped[Decimal] = mapped_column(POINTS)
    commission_points: Mapped[Decimal] = mapped_column(POINTS, default=Decimal("0"))
    points_balance_after: Mapped[Decimal] = mapped_column(POINTS)
    # For SELLs: realized P/L = proceeds - quantity * average cost at time of sale.
    realized_pnl_points: Mapped[Decimal | None] = mapped_column(POINTS, nullable=True)
    executed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    data_date: Mapped[date] = mapped_column(Date)  # trading date of the close used

    stock: Mapped[Stock] = relationship()


class StockPrice(Base):
    __tablename__ = "stock_prices"
    __table_args__ = (UniqueConstraint("stock_id", "trade_date", name="uq_stock_price_stock_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.id", ondelete="CASCADE"), index=True)
    trade_date: Mapped[date] = mapped_column(Date, index=True)
    open: Mapped[Decimal] = mapped_column(PRICE)
    high: Mapped[Decimal] = mapped_column(PRICE)
    low: Mapped[Decimal] = mapped_column(PRICE)
    close: Mapped[Decimal] = mapped_column(PRICE)
    volume: Mapped[int] = mapped_column(BigInteger)
    # Previous close as reported by the exchange for this day. It already reflects any
    # corporate action effective today, so prev_close / yesterday's close reveals splits.
    prev_close: Mapped[Decimal | None] = mapped_column(PRICE, nullable=True)
    source: Mapped[str] = mapped_column(String(32))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class MarketDay(Base):
    """Which days the ingester has checked for an exchange (traded or holiday).

    Lets corporate-action detection trust that two stored rows are consecutive
    trading days for a stock, and makes the deep history backfill resumable.
    """

    __tablename__ = "market_days"
    __table_args__ = (UniqueConstraint("exchange", "day", name="uq_market_day"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    exchange: Mapped[str] = mapped_column(String(16))
    day: Mapped[date] = mapped_column(Date, index=True)
    status: Mapped[str] = mapped_column(String(16))  # ok | holiday


class CorporateAction(Base):
    """A price discontinuity caused by a split, bonus, demerger, rights issue...

    ratio = exchange-adjusted previous close / actual previous close. Prices before
    ex_date are multiplied by ratio to make the history comparable.
    """

    __tablename__ = "corporate_actions"
    __table_args__ = (UniqueConstraint("stock_id", "ex_date", name="uq_corp_action"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.id", ondelete="CASCADE"), index=True)
    ex_date: Mapped[date] = mapped_column(Date)
    ratio: Mapped[Decimal] = mapped_column(Numeric(20, 10))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)


class DailyMarketSnapshot(Base):
    __tablename__ = "daily_market_snapshots"
    __table_args__ = (UniqueConstraint("stock_id", "snapshot_date", name="uq_snapshot_stock_date"),)

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    stock_id: Mapped[int] = mapped_column(ForeignKey("stocks.id", ondelete="CASCADE"), index=True)
    snapshot_date: Mapped[date] = mapped_column(Date, index=True)
    latest_close: Mapped[Decimal] = mapped_column(PRICE)
    previous_close: Mapped[Decimal | None] = mapped_column(PRICE, nullable=True)
    change_points: Mapped[Decimal | None] = mapped_column(PRICE, nullable=True)
    change_percent: Mapped[Decimal | None] = mapped_column(Numeric(12, 4), nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow, onupdate=utcnow)

    stock: Mapped[Stock] = relationship()


class IngestionRun(Base):
    """Audit log of each ingestion job execution, including per-symbol failures."""

    __tablename__ = "ingestion_runs"

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    trigger: Mapped[str] = mapped_column(String(32))  # scheduler | manual | cli
    market: Mapped[str] = mapped_column(String(8))  # ALL | IN | US
    status: Mapped[str] = mapped_column(String(16), default="running")  # running|success|partial|failed
    started_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), default=utcnow)
    finished_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
    rows_written: Mapped[int] = mapped_column(Integer, default=0)
    symbols_ok: Mapped[int] = mapped_column(Integer, default=0)
    symbols_failed: Mapped[int] = mapped_column(Integer, default=0)
    errors: Mapped[dict | None] = mapped_column(JSON, nullable=True)  # {symbol: message}
    message: Mapped[str | None] = mapped_column(Text, nullable=True)
