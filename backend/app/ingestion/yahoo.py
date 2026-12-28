"""Real U.S. stock and world-index prices from Yahoo Finance's public chart endpoint.

``/v8/finance/chart/<symbol>`` returns daily OHLCV (already adjusted for
splits, not for dividends) plus split events, and 5-minute bars for recent
sessions. No API key is needed.

Splits: Yahoo rewrites a stock's whole history after a split. When a split
shows up inside the fetched window, the provider reloads the full history so
the stored rows stay consistent, and reports the split so open positions can
be rescaled (``FetchResult.actions``). Stored Yahoo rows are therefore never
back-adjusted again by :func:`app.ingestion.corporate_actions.adjust_bars`.

A session that is still trading is left out, so a run during U.S. market
hours never stores a half-day "close".
"""
from __future__ import annotations

import json
import logging
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

from app.ingestion.base import DailyBar, FetchResult
from app.ingestion.http import CachedHttpClient, NotFound
from app.models import Exchange, Stock

log = logging.getLogger(__name__)

BASE_URL = "https://query1.finance.yahoo.com/v8/finance/chart/"
HISTORY_START = date(2000, 1, 3)
Q = Decimal("0.0001")
RATIO_Q = Decimal("0.0000000001")


# NSE indexes come from NSE's own files; these Yahoo tickers are used for their 1-day charts.
NSE_INDEX_TICKERS = {
    "NIFTY50": "^NSEI", "BANKNIFTY": "^NSEBANK", "NIFTYIT": "^CNXIT", "NIFTYNEXT50": "^NSMIDCP",
    "NIFTY500": "^CRSLDX", "NIFTYAUTO": "^CNXAUTO", "NIFTYPHARMA": "^CNXPHARMA", "NIFTYFMCG": "^CNXFMCG",
    "NIFTYMETAL": "^CNXMETAL",
}


def has_yahoo_ticker(stock: Stock) -> bool:
    """An index whose daily prices come from Yahoo (its provider_symbol is a Yahoo ticker)."""
    ps = stock.provider_symbol or ""
    # "^GSPC", "000001.SS" -- not NSE index names like "Nifty 50|CNX Nifty" or "DERIVED:..."
    return stock.exchange == Exchange.INDEX and (ps.startswith("^") or ("." in ps and " " not in ps and "|" not in ps))


def yahoo_symbol(stock: Stock) -> str:
    """AAPL -> AAPL, BRK.B -> BRK-B, TCS (NSE) -> TCS.NS, SPX -> ^GSPC (its provider_symbol)."""
    ps = stock.provider_symbol
    if stock.exchange == Exchange.NSE:
        return f"{ps or stock.symbol}.NS"
    if stock.exchange == Exchange.INDEX:
        if has_yahoo_ticker(stock):
            return ps
        return NSE_INDEX_TICKERS.get(stock.symbol, stock.symbol)
    return (ps or stock.symbol).replace(".", "-")


@dataclass(frozen=True)
class Split:
    ex_date: date
    ratio: Decimal  # price factor: a 4-for-1 split is 0.25


@dataclass
class Chart:
    bars: list[DailyBar]
    splits: list[Split]
    gmtoffset: int
    timezone: str
    timestamps: list[int]
    closes: list[float | None]
    previous_close: float | None
    trading_end: int | None  # end of the current/last regular session (epoch seconds)


def _dec(v: float | None) -> Decimal | None:
    if v is None:
        return None
    return Decimal(repr(float(v))).quantize(Q, ROUND_HALF_UP)


def parse_chart(content: bytes) -> Chart:
    data = json.loads(content)
    chart = data.get("chart") or {}
    if chart.get("error"):
        err = chart["error"]
        raise ValueError(err.get("description") or err.get("code") or "chart error")
    result = (chart.get("result") or [None])[0]
    if not result:
        raise ValueError("empty chart result")
    meta = result.get("meta") or {}
    off = int(meta.get("gmtoffset") or 0)
    ts = result.get("timestamp") or []
    quote = ((result.get("indicators") or {}).get("quote") or [{}])[0]
    o, h, l, c, v = (quote.get(k) or [None] * len(ts) for k in ("open", "high", "low", "close", "volume"))
    by_day: dict[date, DailyBar] = {}
    for i, t in enumerate(ts):
        close = _dec(c[i])
        if close is None or close <= 0:
            continue
        d = datetime.fromtimestamp(t + off, timezone.utc).date()
        hi, lo, op = _dec(h[i]) or close, _dec(l[i]) or close, _dec(o[i]) or close
        by_day[d] = DailyBar(d, op, max(hi, op, close), min(lo, op, close), close, int(v[i] or 0))
    splits = []
    for ev in ((result.get("events") or {}).get("splits") or {}).values():
        try:
            num, den = Decimal(str(ev["numerator"])), Decimal(str(ev["denominator"]))
            if num > 0 and den > 0 and num != den:
                d = datetime.fromtimestamp(int(ev["date"]) + off, timezone.utc).date()
                splits.append(Split(d, (den / num).quantize(RATIO_Q, ROUND_HALF_UP)))
        except (KeyError, TypeError, ValueError, ArithmeticError):
            continue
    regular = ((meta.get("currentTradingPeriod") or {}).get("regular") or {})
    return Chart(
        bars=[by_day[d] for d in sorted(by_day)],
        splits=sorted(splits, key=lambda s: s.ex_date),
        gmtoffset=off,
        timezone=meta.get("exchangeTimezoneName") or meta.get("timezone") or "UTC",
        timestamps=list(ts),
        closes=list(c),
        previous_close=meta.get("chartPreviousClose") or meta.get("previousClose"),
        trading_end=regular.get("end"),
    )


def _epoch(d: date) -> int:
    return int(datetime(d.year, d.month, d.day, tzinfo=timezone.utc).timestamp())


class YahooChartProvider:
    name = "yahoo"

    def __init__(
        self,
        client: CachedHttpClient,
        base_url: str = BASE_URL,
        min_interval: float = 0.25,
        sleep=time.sleep,
        clock=time.monotonic,
        now=None,
    ) -> None:
        self.client = client
        self.base_url = base_url
        self.min_interval = min_interval
        self._sleep = sleep
        self._clock = clock
        self._now = now or (lambda: datetime.now(timezone.utc))
        self._last: float | None = None

    def _get(self, symbol: str, params: dict) -> bytes:
        if self._last is not None:
            wait = self.min_interval - (self._clock() - self._last)
            if wait > 0:
                self._sleep(wait)
        self._last = self._clock()
        content, _ = self.client.get_bytes(self.base_url + symbol, params=params)
        return content

    def chart_daily(self, symbol: str, start: date, end: date) -> Chart:
        params = {
            "period1": _epoch(start),
            "period2": _epoch(end + timedelta(days=1)),
            "interval": "1d",
            "events": "split",
            "includePrePost": "false",
        }
        chart = parse_chart(self._get(symbol, params))
        # Drop a session that has not closed yet (a run during market hours).
        now = int(self._now().timestamp())
        if chart.bars and chart.trading_end and now < int(chart.trading_end):
            live_day = datetime.fromtimestamp(int(chart.trading_end) + chart.gmtoffset, timezone.utc).date()
            chart.bars = [b for b in chart.bars if b.trade_date < live_day]
        return chart

    def splits(self, symbol: str) -> list[Split]:
        """Every split and bonus issue Yahoo knows for ``symbol`` (one small monthly chart)."""
        return parse_chart(self._get(symbol, {"range": "max", "interval": "1mo", "events": "split"})).splits

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:
        res = FetchResult()
        for s in stocks:
            sym = yahoo_symbol(s)
            try:
                chart = self.chart_daily(sym, start, end)
                full_load = start <= HISTORY_START
                # On a full load every past split is already in the prices; on an update, a split
                # inside the window means Yahoo rewrote the history and positions must be rescaled.
                recent = [] if full_load else [sp for sp in chart.splits if start <= sp.ex_date <= end]
                if recent:
                    chart = self.chart_daily(sym, HISTORY_START, end)
                    res.notes.append(f"{s.symbol}: split on {recent[-1].ex_date}, history reloaded")
                for sp in recent:
                    res.actions.setdefault(s.id, []).append((sp.ex_date, sp.ratio))
                bars = [b for b in chart.bars if b.trade_date <= end]
                if not bars:
                    res.errors[s.symbol] = f"no prices from Yahoo for {sym}"
                    continue
                res.bars[s.id] = bars
            except NotFound:
                res.errors[s.symbol] = f"unknown symbol {sym}"
            except Exception as exc:  # one bad symbol must not stop the rest
                res.errors[s.symbol] = f"{sym}: {exc}"[:300]
        return res

    def intraday(self, stock: Stock, day: date) -> dict | None:
        """5-minute closes for ``day`` (the stock's latest daily close), or None.

        Returned as a compact dict: minutes since local midnight, closes, and the previous close.
        """
        chart = parse_chart(self._get(yahoo_symbol(stock), {"range": "5d", "interval": "5m", "includePrePost": "false"}))
        mins: list[int] = []
        closes: list[float] = []
        prev_day_close: float | None = None
        for t, c in zip(chart.timestamps, chart.closes):
            if c is None:
                continue
            local = datetime.fromtimestamp(t + chart.gmtoffset, timezone.utc)
            if local.date() < day:
                prev_day_close = c  # last 5-minute close of an earlier session
            elif local.date() == day:
                mins.append(local.hour * 60 + local.minute)
                closes.append(round(float(c), 4))
        if len(closes) < 2:
            return None
        return {"d": day.isoformat(), "tz": chart.timezone, "m": mins, "c": closes, "pc": prev_day_close}
