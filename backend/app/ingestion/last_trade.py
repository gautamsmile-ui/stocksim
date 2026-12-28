"""Last traded prices of NSE stocks for the static edition.

NSE's official closing price (used for every trade in the app) is a weighted
average of the last 30 minutes of trading. Many websites, Google included,
show the price of the very last trade instead, so the two can differ a lot on
a volatile day. ``last_trade.json`` carries the last traded price from the same
bhavcopy so the app can show both.
"""
from __future__ import annotations

import json
import logging
from datetime import date, datetime, timezone
from pathlib import Path

from app.ingestion.nse import parse_bhavcopy

log = logging.getLogger(__name__)


def export_last_trade(out: Path, provider, day: date | None, cache_dir: Path | None = None, symbols: set[str] | None = None) -> dict:
    """Write ``out/last_trade.json`` for trading day ``day``: {date, source, prices: {SYMBOL: "438.50"}}.

    If the file cannot be downloaded now, the copy saved in ``cache_dir`` is reused when it is for
    the same day; otherwise an empty file is written (the app then shows only the official close).
    ``symbols`` limits the file to the stocks the app lists."""
    cache = cache_dir / "last_trade.json" if cache_dir else None
    doc: dict | None = None
    if provider is not None and day is not None:
        try:
            content = provider._download(day)
            if content:
                rows = parse_bhavcopy(content, day)
                prices = {sym: str(r["last"]) for sym, r in sorted(rows.items()) if r.get("last") and r["trade_date"] == day and (symbols is None or sym in symbols)}
                doc = {"date": day.isoformat(), "source": "nse_bhavcopy", "prices": prices}
        except Exception as e:  # network or parse error: fall back to the cache below
            log.warning("last traded prices for %s unavailable: %s", day, e)
    if doc is None and cache and cache.exists():
        try:
            cached = json.loads(cache.read_text())
            if day is None or cached.get("date") == day.isoformat():
                doc = cached
        except (ValueError, OSError):
            pass
    if doc is None:
        doc = {"date": day.isoformat() if day else None, "source": "nse_bhavcopy", "prices": {}}
    doc["generated_at"] = datetime.now(timezone.utc).isoformat()
    out.mkdir(parents=True, exist_ok=True)
    (out / "last_trade.json").write_text(json.dumps(doc, separators=(",", ":")))
    if cache and doc["prices"]:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(doc, separators=(",", ":")))
    return doc
