"""Provider-agnostic types for end-of-day market data."""
from __future__ import annotations

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Protocol

from app.models import Stock


@dataclass(frozen=True)
class DailyBar:
    trade_date: date
    open: Decimal
    high: Decimal
    low: Decimal
    close: Decimal
    volume: int
    prev_close: Decimal | None = None  # exchange-reported, adjusted for corporate actions


@dataclass
class FetchResult:
    """Output of a provider fetch.

    bars:      stock_id -> list of bars
    errors:    symbol -> human readable error (one per failed symbol)
    isin:      stock_id -> ISIN learned from the source (NSE only)
    notes:     informational messages (e.g. "2026-01-26: no bhavcopy (holiday)")
    market_days: day -> "ok" | "holiday" for every day the provider checked
    actions:   stock_id -> [(ex_date, price ratio)] for splits the source reported
               (its bars are already adjusted; the actions only rescale open positions)
    """

    bars: dict[int, list[DailyBar]] = field(default_factory=dict)
    errors: dict[str, str] = field(default_factory=dict)
    isin: dict[int, str] = field(default_factory=dict)
    notes: list[str] = field(default_factory=list)
    market_days: dict[date, str] = field(default_factory=dict)
    actions: dict[int, list[tuple[date, Decimal]]] = field(default_factory=dict)

    def add_bar(self, stock_id: int, bar: DailyBar) -> None:
        self.bars.setdefault(stock_id, []).append(bar)


class PriceProvider(Protocol):
    name: str

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:  # pragma: no cover
        ...


class ProviderError(Exception):
    """Raised for unrecoverable provider errors (bad key, exhausted quota...)."""
