"""U.S. end-of-day data from Alpha Vantage TIME_SERIES_DAILY.

Free keys are limited (currently 25 requests/day and ~5/minute). The provider:
* spaces requests by ``min_interval`` seconds,
* keeps a per-day request counter on disk and stops before exceeding the daily budget,
* caches every successful JSON response per (symbol, outputsize, US trading date),
* retries transient network errors with exponential backoff (via CachedHttpClient),
* falls back from outputsize=full to compact if the key is not entitled to full history.
"""
from __future__ import annotations

import json
import logging
import time
from datetime import date, datetime
from decimal import Decimal
from pathlib import Path
from zoneinfo import ZoneInfo

from app.ingestion.base import DailyBar, FetchResult, ProviderError
from app.ingestion.http import CachedHttpClient
from app.models import Stock

log = logging.getLogger(__name__)
NY = ZoneInfo("America/New_York")


class RateLimited(Exception):
    pass


class AlphaVantageProvider:
    name = "alpha_vantage"

    def __init__(
        self,
        client: CachedHttpClient,
        api_key: str,
        base_url: str = "https://www.alphavantage.co/query",
        min_interval: float = 12.5,
        daily_limit: int = 25,
        allow_full: bool = True,
        cache_dir: Path | None = None,
        sleep=time.sleep,
        clock=time.monotonic,
    ) -> None:
        self.client = client
        self.api_key = api_key
        self.base_url = base_url
        self.min_interval = min_interval
        self.daily_limit = daily_limit
        self.allow_full = allow_full
        self.cache_dir = Path(cache_dir or client.cache_dir) / "alphavantage"
        self.cache_dir.mkdir(parents=True, exist_ok=True)
        self._sleep = sleep
        self._clock = clock
        self._last_call: float | None = None

    # ---- budget / pacing -------------------------------------------------
    def _budget_file(self) -> Path:
        return self.cache_dir / f"requests_{datetime.now(NY):%Y%m%d}.count"

    def _used_today(self) -> int:
        f = self._budget_file()
        try:
            return int(f.read_text().strip() or 0)
        except (FileNotFoundError, ValueError):
            return 0

    def _record_call(self) -> None:
        f = self._budget_file()
        f.write_text(str(self._used_today() + 1))

    def _pace(self) -> None:
        if self._last_call is not None:
            wait = self.min_interval - (self._clock() - self._last_call)
            if wait > 0:
                self._sleep(wait)
        self._last_call = self._clock()

    # ---- request ---------------------------------------------------------
    def _request(self, symbol: str, outputsize: str) -> dict:
        today_key = f"{datetime.now(NY):%Y%m%d}"
        cache_file = self.cache_dir / f"{symbol}_{outputsize}_{today_key}.json"
        if cache_file.exists():
            return json.loads(cache_file.read_text())
        if self._used_today() >= self.daily_limit:
            raise RateLimited(f"Alpha Vantage daily budget of {self.daily_limit} requests exhausted")

        self._pace()
        params = {"function": "TIME_SERIES_DAILY", "symbol": symbol, "outputsize": outputsize, "apikey": self.api_key}
        content, _ = self.client.get_bytes(self.base_url, params=params, cache_key=None)
        self._record_call()
        data = json.loads(content)
        if "Error Message" in data:
            raise ProviderError(f"Alpha Vantage error: {data['Error Message'][:200]}")
        info = data.get("Note") or data.get("Information")
        if info and "Time Series (Daily)" not in data:
            lowered = info.lower()
            if "premium" in lowered and outputsize == "full":
                raise PermissionError(info)
            if "rate limit" in lowered or "frequency" in lowered or "requests per" in lowered:
                raise RateLimited(info[:200])
            raise ProviderError(info[:200])
        if "Time Series (Daily)" not in data:
            raise ProviderError("unexpected Alpha Vantage response")
        cache_file.write_text(json.dumps(data))
        return data

    def fetch_symbol(self, symbol: str, outputsize: str) -> dict:
        try:
            return self._request(symbol, outputsize)
        except PermissionError:
            log.info("outputsize=full not available for this key, falling back to compact for %s", symbol)
            return self._request(symbol, "compact")
        except RateLimited as exc:
            if "daily" in str(exc).lower():
                raise
            # Per-minute limit: wait a minute once, then retry.
            log.warning("Alpha Vantage per-minute limit hit, sleeping 60s")
            self._sleep(60)
            return self._request(symbol, outputsize)

    @staticmethod
    def parse(data: dict, start: date, end: date) -> list[DailyBar]:
        series = data.get("Time Series (Daily)", {})
        bars = []
        for dstr, v in series.items():
            d = date.fromisoformat(dstr)
            if d < start or d > end:
                continue
            bars.append(
                DailyBar(
                    trade_date=d,
                    open=Decimal(v["1. open"]),
                    high=Decimal(v["2. high"]),
                    low=Decimal(v["3. low"]),
                    close=Decimal(v["4. close"]),
                    volume=int(Decimal(v["5. volume"])),
                )
            )
        return sorted(bars, key=lambda b: b.trade_date)

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:
        result = FetchResult()
        if not self.api_key:
            for s in stocks:
                result.errors[s.symbol] = "ALPHA_VANTAGE_API_KEY is not configured"
            return result
        # compact = last 100 trading days, enough for daily updates.
        outputsize = "full" if self.allow_full and (end - start).days > 140 else "compact"
        budget_exhausted = False
        for stock in stocks:
            if budget_exhausted:
                result.errors[stock.symbol] = "skipped: Alpha Vantage daily request budget exhausted"
                continue
            try:
                data = self.fetch_symbol(stock.provider_symbol or stock.symbol, outputsize)
                bars = self.parse(data, start, end)
                for b in bars:
                    result.add_bar(stock.id, b)
                if not bars:
                    result.notes.append(f"{stock.symbol}: no new bars between {start} and {end}")
            except RateLimited as exc:
                budget_exhausted = True
                result.errors[stock.symbol] = str(exc)
            except Exception as exc:  # log and continue with the next symbol
                log.exception("Alpha Vantage fetch failed for %s", stock.symbol)
                result.errors[stock.symbol] = f"{type(exc).__name__}: {exc}"[:500]
        return result
