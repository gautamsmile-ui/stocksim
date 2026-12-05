"""Pydantic request/response models.

Decimal fields are serialised as JSON strings to preserve exact precision.
"""
from __future__ import annotations

from datetime import date, datetime
from decimal import Decimal
from typing import Generic, Literal, TypeVar

from pydantic import BaseModel, ConfigDict, EmailStr, Field, field_validator, model_validator

T = TypeVar("T")


class ORM(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class Page(BaseModel, Generic[T]):
    items: list[T]
    total: int
    page: int
    page_size: int
    pages: int


# ------------------------------------------------------------------ auth / users
class RegisterRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=8, max_length=128)
    display_name: str = Field(min_length=1, max_length=100)

    @field_validator("display_name")
    @classmethod
    def strip_name(cls, v: str) -> str:
        v = v.strip()
        if not v:
            raise ValueError("display_name must not be blank")
        return v


class LoginRequest(BaseModel):
    email: EmailStr
    password: str = Field(min_length=1, max_length=128)


class UserOut(ORM):
    id: int
    email: str
    display_name: str
    is_admin: bool
    created_at: datetime


class TokenResponse(BaseModel):
    access_token: str
    token_type: Literal["bearer"] = "bearer"
    expires_in: int
    user: UserOut


# ------------------------------------------------------------------ stocks
class StockOut(ORM):
    id: int
    symbol: str
    exchange: str
    company_name: str
    currency: str
    sector: str | None
    isin: str | None = None
    is_active: bool
    market: str


class QuoteOut(BaseModel):
    snapshot_date: date | None = None
    latest_close: Decimal | None = None
    previous_close: Decimal | None = None
    change_points: Decimal | None = None
    change_percent: Decimal | None = None


class StockWithQuote(StockOut):
    quote: QuoteOut


class PricePoint(BaseModel):
    trade_date: date
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int


class StockHistory(BaseModel):
    stock_id: int
    range: str
    source: str | None
    points: list[PricePoint]


class StockCreate(BaseModel):
    symbol: str = Field(min_length=1, max_length=32, pattern=r"^[A-Za-z0-9&\-\.]+$")
    exchange: Literal["NSE", "NASDAQ", "NYSE", "INDEX"]
    company_name: str = Field(min_length=1, max_length=255)
    currency: str | None = Field(default=None, min_length=3, max_length=3)
    sector: str | None = Field(default=None, max_length=100)
    provider_symbol: str | None = Field(default=None, max_length=100)
    is_active: bool = True


class StockUpdate(BaseModel):
    company_name: str | None = Field(default=None, min_length=1, max_length=255)
    sector: str | None = Field(default=None, max_length=100)
    provider_symbol: str | None = Field(default=None, max_length=100)
    is_active: bool | None = None


# ------------------------------------------------------------------ trading
POSITIVE_POINTS = Field(default=None, gt=0, max_digits=20, decimal_places=4)
POSITIVE_QTY = Field(default=None, gt=0, max_digits=24, decimal_places=8)


class BuyRequest(BaseModel):
    stock_id: int
    amount_points: Decimal | None = POSITIVE_POINTS
    quantity: Decimal | None = POSITIVE_QTY

    @model_validator(mode="after")
    def exactly_one(self):
        if (self.amount_points is None) == (self.quantity is None):
            raise ValueError("Provide exactly one of amount_points or quantity")
        return self


class SellRequest(BaseModel):
    stock_id: int
    quantity: Decimal | None = POSITIVE_QTY
    amount_points: Decimal | None = POSITIVE_POINTS
    sell_all: bool = False

    @model_validator(mode="after")
    def exactly_one(self):
        given = sum([self.quantity is not None, self.amount_points is not None, self.sell_all])
        if given != 1:
            raise ValueError("Provide exactly one of quantity, amount_points or sell_all=true")
        return self


class TransactionOut(ORM):
    id: int
    stock_id: int
    symbol: str
    exchange: str
    company_name: str
    transaction_type: str
    quantity: Decimal
    price_points_per_share: Decimal
    total_points: Decimal
    commission_points: Decimal
    points_balance_after: Decimal
    realized_pnl_points: Decimal | None
    executed_at: datetime
    data_date: date


class HoldingOut(BaseModel):
    stock_id: int
    symbol: str
    exchange: str
    company_name: str
    sector: str | None
    quantity: Decimal
    average_cost_points: Decimal
    cost_basis_points: Decimal
    latest_close: Decimal | None
    price_date: date | None
    market_value_points: Decimal
    unrealized_pnl_points: Decimal
    unrealized_pnl_percent: Decimal | None
    day_change_points: Decimal
    allocation_percent: Decimal


class PortfolioSummary(BaseModel):
    portfolio_id: int
    name: str
    starting_points: Decimal
    available_points: Decimal
    invested_points: Decimal  # cost basis of open positions
    holdings_value_points: Decimal
    total_value_points: Decimal
    unrealized_pnl_points: Decimal
    realized_pnl_points: Decimal
    total_return_points: Decimal
    total_return_percent: Decimal
    day_change_points: Decimal
    day_change_percent: Decimal | None
    created_at: datetime


class PortfolioDetail(PortfolioSummary):
    holdings: list[HoldingOut]


class OrderResult(BaseModel):
    transaction: TransactionOut
    portfolio: PortfolioSummary


class ResetRequest(BaseModel):
    confirm: Literal[True]


class DashboardOut(BaseModel):
    portfolio: PortfolioSummary
    top_gainers: list[StockWithQuote]
    top_losers: list[StockWithQuote]
    recent_transactions: list[TransactionOut]
    market_status: "MarketStatus"


# ------------------------------------------------------------------ market / admin
class MarketDataStatus(BaseModel):
    market: str
    latest_trade_date: date | None
    stocks_with_data: int
    active_stocks: int


class MarketStatus(BaseModel):
    data_mode: str
    markets: list[MarketDataStatus]


class IngestRequest(BaseModel):
    market: Literal["ALL", "IN", "US"] = "ALL"
    backfill_days: int | None = Field(default=None, ge=1, le=3650)
    symbols: list[str] | None = None


class IngestionRunOut(ORM):
    id: int
    trigger: str
    market: str
    status: str
    started_at: datetime
    finished_at: datetime | None
    rows_written: int
    symbols_ok: int
    symbols_failed: int
    errors: dict | None
    message: str | None


DashboardOut.model_rebuild()
