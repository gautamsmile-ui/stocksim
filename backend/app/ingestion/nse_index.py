"""NSE index closes from NSE's daily "all indices" archive file.

  https://nsearchives.nseindia.com/content/indices/ind_close_all_DDMMYYYY.csv
  columns: Index Name, Index Date, Open Index Value, High Index Value,
           Low Index Value, Closing Index Value, Points Change, Change(%), Volume, ...

``Stock.provider_symbol`` holds the index name, with older names separated by
"|" (NSE renamed "CNX Nifty" to "Nifty 50" in 2015, for example).

SENSEX is a BSE index and BSE offers no comparable free archive, so it is
*derived*: ``DERIVED:<index name>:<multiplier>`` scales another index (SENSEX
has tracked NIFTY 50 at roughly 3.2-3.4x for two decades). The UI labels it
as an estimate.
"""
from __future__ import annotations

import csv
import io
import logging
import re
from datetime import date, datetime
from decimal import ROUND_HALF_UP, Decimal

from app.ingestion.base import DailyBar, FetchResult
from app.ingestion.http import CachedHttpClient, NotFound
from app.ingestion.nse import MAX_CONSECUTIVE_FAILURES, _dec, trading_day_candidates
from app.models import Stock

log = logging.getLogger(__name__)
Q = Decimal("0.01")


def index_url(base: str, d: date) -> str:
    return f"{base}/content/indices/ind_close_all_{d:%d%m%Y}.csv"


def norm(name: str) -> str:
    return re.sub(r"\s+", " ", name.strip().lower())


def parse_index_file(content: bytes, expected: date) -> dict[str, DailyBar]:
    text = content.decode("utf-8-sig", errors="replace")
    reader = csv.DictReader(io.StringIO(text))
    reader.fieldnames = [f.strip() for f in (reader.fieldnames or [])]
    out: dict[str, DailyBar] = {}
    for raw in reader:
        r = {k.strip(): (v or "").strip() for k, v in raw.items() if k}
        name = r.get("Index Name")
        c = _dec(r.get("Closing Index Value"))
        if not name or c is None or c <= 0:
            continue
        o = _dec(r.get("Open Index Value")) or c
        h = _dec(r.get("High Index Value")) or max(o, c)
        l = _dec(r.get("Low Index Value")) or min(o, c)
        chg = _dec(r.get("Points Change"))
        vol = _dec(r.get("Volume"))
        td = expected
        ds = r.get("Index Date")
        for fmt in ("%d-%m-%Y", "%d-%b-%Y", "%d/%m/%Y"):
            try:
                td = datetime.strptime(ds, fmt).date()
                break
            except (TypeError, ValueError):
                continue
        prev = (c - chg) if chg is not None else None
        out[norm(name)] = DailyBar(td, o, h, l, c, int(vol or 0), prev)
    return out


def bar_for(stock: Stock, rows: dict[str, DailyBar]) -> DailyBar | None:
    spec = stock.provider_symbol or stock.company_name
    mult = Decimal(1)
    if spec.startswith("DERIVED:"):
        _, spec, m = spec.split(":", 2)
        mult = Decimal(m)
    for alias in spec.split("|"):
        b = rows.get(norm(alias))
        if b is not None:
            if mult == 1:
                return b
            s = lambda x: None if x is None else (x * mult).quantize(Q, ROUND_HALF_UP)  # noqa: E731
            return DailyBar(b.trade_date, s(b.open), s(b.high), s(b.low), s(b.close), 0, s(b.prev_close))
    return None


class NSEIndexProvider:
    name = "nse_indices"

    def __init__(self, client: CachedHttpClient, base_url: str, today: date | None = None) -> None:
        self.client = client
        self.base_url = base_url.rstrip("/")
        self.today = today

    def download(self, d: date) -> dict[str, DailyBar] | None:
        url = index_url(self.base_url, d)
        today = self.today or date.today()
        try:
            content, _ = self.client.get_bytes(url, cache_key=url if d < today else None, suffix=".csv")
        except NotFound:
            return None
        return parse_index_file(content, d)

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:
        result = FetchResult()
        seen: set[int] = set()
        failures, files_ok, errors = 0, 0, []
        for d in trading_day_candidates(start, end):
            if failures >= MAX_CONSECUTIVE_FAILURES:
                errors.append("stopped after repeated download failures")
                break
            try:
                rows = self.download(d)
                failures = 0
            except Exception as exc:
                failures += 1
                errors.append(f"{d}: {exc}")
                continue
            if rows is None:
                continue
            files_ok += 1
            for s in stocks:
                b = bar_for(s, rows)
                if b is not None:
                    seen.add(s.id)
                    result.add_bar(s.id, b)
        for s in stocks:
            if s.id not in seen and (files_ok or errors):
                result.errors[s.symbol] = (
                    "index not found in NSE index file" if files_ok else "index file download failed: " + "; ".join(errors[-2:])
                )
        result.notes.extend(errors)
        return result
