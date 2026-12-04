"""Deterministic synthetic prices for offline development and tests ONLY.

Enabled with MARKET_DATA_MODE=demo. The application refuses to start with this
provider when APP_ENV=production, and rows are stored with source="demo" so
they can never be mistaken for real data.
"""
from __future__ import annotations

import hashlib
import math
import random
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from app.ingestion.base import DailyBar, FetchResult
from app.models import Exchange, Stock

ANCHOR = date(2024, 7, 1)
Q = Decimal("0.01")


def _seed(symbol: str) -> int:
    return int(hashlib.sha256(symbol.encode()).hexdigest()[:12], 16)


def _q(x: float) -> Decimal:
    return Decimal(str(x)).quantize(Q, rounding=ROUND_HALF_UP)


class DemoProvider:
    name = "demo"

    def __init__(self, holidays: set[date] | None = None) -> None:
        self.holidays = holidays or set()

    def series(self, stock: Stock, end: date) -> list[DailyBar]:
        rng = random.Random(_seed(f"{stock.exchange}:{stock.symbol}"))
        base = rng.uniform(80, 400) if stock.exchange != Exchange.NSE else rng.uniform(150, 4000)
        drift = rng.uniform(-0.0004, 0.0007)
        vol = rng.uniform(0.007, 0.018)
        price = base
        bars: list[DailyBar] = []
        d = ANCHOR
        while d <= end:
            if d.weekday() < 5 and d not in self.holidays:
                ret = drift + vol * rng.gauss(0, 1)
                o = price * (1 + rng.gauss(0, vol / 3))
                c = max(1.0, price * math.exp(ret))
                h = max(o, c) * (1 + abs(rng.gauss(0, vol / 2)))
                l = min(o, c) * (1 - abs(rng.gauss(0, vol / 2)))
                bars.append(DailyBar(d, _q(o), _q(h), _q(l), _q(c), int(rng.uniform(2e5, 9e6))))
                price = c
            d += timedelta(days=1)
        return bars

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:
        result = FetchResult()
        for s in stocks:
            for b in self.series(s, end):
                if b.trade_date >= start:
                    result.add_bar(s.id, b)
        return result
