"""Deterministic simulated prices.

Used for (a) stocks that have no real data source, such as U.S. stocks in the
GitHub Pages edition and private companies (exchange PRIVATE), and (b) offline
development with MARKET_DATA_MODE=demo. Rows are stored with source="demo" and the
UI labels them "Simulated" so they can never be mistaken for real market data.

Model (per stock, seeded by its symbol so every run reproduces the same history):
  * log-price follows a mean-reverting random walk around a gently rising trend,
    so prices move realistically but stay in a sensible range over the years;
  * daily volatility comes from ``Stock.sim_volatility`` (default 1.2%-2.8%);
  * rare shock days: roughly once a year a sudden crash of 8-15%, and somewhat
    less often a jump of 6-12%; small fat-tail moves happen more often;
  * the whole series is scaled so the price on REFERENCE_DATE equals
    ``Stock.reference_price`` (an approximate real-world level), and from there it
    keeps evolving day by day.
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
HISTORY_START = date(2019, 7, 1)  # earlier history is generated backwards from ANCHOR
REFERENCE_DATE = date(2026, 12, 4)
Q = Decimal("0.01")

CRASH_PROB = 1 / 260  # ~once a year
JUMP_PROB = 1 / 400
MEAN_REVERSION = 0.006  # pull toward trend per day (half-life ~4 months)


def _seed(text: str) -> int:
    return int(hashlib.sha256(text.encode()).hexdigest()[:12], 16)


def _q(x: float) -> Decimal:
    return Decimal(str(round(x, 6))).quantize(Q, rounding=ROUND_HALF_UP)


class DemoProvider:
    name = "demo"

    def __init__(self, holidays: set[date] | None = None) -> None:
        self.holidays = holidays or set()

    def _params(self, stock: Stock, rng: random.Random) -> tuple[float, float, float]:
        if stock.reference_price:
            ref = float(stock.reference_price)
        elif stock.exchange == Exchange.NSE:
            ref = rng.uniform(150, 4000)
        else:
            ref = rng.uniform(30, 400)
        if stock.sim_volatility:
            vol = float(stock.sim_volatility)
        else:
            vol = rng.uniform(0.012, 0.028) if stock.exchange == Exchange.PRIVATE else rng.uniform(0.011, 0.022)
        trend = rng.uniform(0.04, 0.16) / 252  # 4%-16% a year
        return ref, vol, trend

    def series(self, stock: Stock, end: date) -> list[DailyBar]:
        rng = random.Random(_seed(f"{stock.exchange.value}:{stock.symbol}"))
        ref, vol, trend = self._params(stock, rng)
        days: list[date] = []
        closes: list[float] = []
        extras: list[tuple[float, float, float, int]] = []

        x = rng.gauss(0, 0.1)  # log deviation from trend
        log_trend = 0.0
        d, ref_index = ANCHOR, None
        while d <= end:
            if d.weekday() < 5 and d not in self.holidays:
                prev_close = math.exp(log_trend + x)
                shock = 0.0
                u = rng.random()
                if u < CRASH_PROB:
                    shock = -rng.uniform(0.08, 0.15)
                elif u < CRASH_PROB + JUMP_PROB:
                    shock = rng.uniform(0.06, 0.12)
                eps = rng.gauss(0, 1)
                if rng.random() < 0.05:  # fat tails
                    eps *= 2.2
                log_trend += trend
                x = x * (1 - MEAN_REVERSION) + vol * eps + math.log1p(shock)
                close = math.exp(log_trend + x)
                gap = rng.gauss(0, vol / 3)
                open_ = prev_close * math.exp(gap) if shock == 0 else prev_close * (1 + shock * rng.uniform(0.5, 1.0))
                high = max(open_, close) * (1 + abs(rng.gauss(0, vol / 2)))
                low = min(open_, close) * (1 - abs(rng.gauss(0, vol / 2)))
                volume = int(rng.uniform(2e5, 9e6) * (3 if shock else 1))
                days.append(d)
                closes.append(close)
                extras.append((open_, high, low, volume))
                if d <= REFERENCE_DATE:
                    ref_index = len(closes) - 1
            d += timedelta(days=1)

        if not closes:
            return []
        scale = ref / closes[ref_index if ref_index is not None else -1]
        forward = [
            DailyBar(day, _q(o * scale), _q(h * scale), _q(l * scale), _q(c * scale), v)
            for day, c, (o, h, l, v) in zip(days, closes, extras)
        ]
        return self._backward(stock, closes[0] * scale, vol, trend) + forward

    def _backward(self, stock: Stock, first_close: float, vol: float, trend: float) -> list[DailyBar]:
        """History before ANCHOR, walked backwards with its own random stream.

        Using a separate stream keeps every price from ANCHOR onwards identical
        to earlier versions, so existing simulated portfolios are unaffected.
        """
        rng = random.Random(_seed(f"back:{stock.exchange.value}:{stock.symbol}"))
        out: list[DailyBar] = []
        x = 0.0  # log deviation from the (backwards) trend line
        log_trend = math.log(first_close)
        d = ANCHOR - timedelta(days=1)
        while d >= HISTORY_START:
            if d.weekday() < 5 and d not in self.holidays:
                shock = 0.0
                u = rng.random()
                if u < CRASH_PROB:
                    shock = rng.uniform(0.08, 0.15)  # backwards, a crash shows as a higher earlier price
                elif u < CRASH_PROB + JUMP_PROB:
                    shock = -rng.uniform(0.06, 0.12)
                eps = rng.gauss(0, 1) * (2.2 if rng.random() < 0.05 else 1)
                log_trend -= trend
                x = x * (1 - MEAN_REVERSION) + vol * eps + math.log1p(shock)
                close = math.exp(log_trend + x)
                open_ = close * math.exp(rng.gauss(0, vol / 3))
                high = max(open_, close) * (1 + abs(rng.gauss(0, vol / 2)))
                low = min(open_, close) * (1 - abs(rng.gauss(0, vol / 2)))
                out.append(DailyBar(d, _q(open_), _q(high), _q(low), _q(close), int(rng.uniform(2e5, 9e6))))
            d -= timedelta(days=1)
        return out[::-1]

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:
        result = FetchResult()
        for s in stocks:
            for b in self.series(s, end):
                if b.trade_date >= start:
                    result.add_bar(s.id, b)
        return result
