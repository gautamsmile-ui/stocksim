"""Build the static market-data bundle used by the GitHub Pages edition.

Runs the normal ingestion pipeline (NSE bhavcopy + Alpha Vantage) into a local
database, then writes JSON files that the static frontend reads:

  <out>/meta.json                    generation time, data sources, per-market status
  <out>/stocks.json                  universe with latest quote
  <out>/history/<EXCHANGE>_<SYMBOL>.json   daily OHLCV (up to ~3 years)

Usage (GitHub Actions does this daily):
  DATABASE_URL=sqlite:///data_cache/stocksim.db python -m app.export_static --out ../frontend/public/data

INGEST_MARKETS=IN or US limits which markets are fetched on this run (default both).

If ALLOW_DEMO_FALLBACK=true, stocks that still have no real prices after
ingestion get clearly-labelled synthetic prices (source "demo") so the site is
usable before data sources are configured. Real data always replaces them on a
later successful run.
"""
from __future__ import annotations

import argparse
import json
import logging
import os
import re
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

from sqlalchemy import delete, func, select

from app import models  # noqa: F401
from app.cli import DEFAULT_SEED, seed_stocks
from app.db import Base, get_engine, session_factory
from app.ingestion.demo import DemoProvider
from app.config import get_settings
from app.ingestion.nse_discovery import discover_nse_stocks
from app.ingestion.service import build_providers, refresh_snapshot, run_ingestion, upsert_prices
from app.models import US_EXCHANGES, DailyMarketSnapshot, Exchange, Stock, StockPrice
from app.repositories.market import latest_snapshots

log = logging.getLogger("export_static")
HISTORY_DAYS = 3 * 366


def _s(v: Decimal | None) -> str | None:
    return None if v is None else str(v.quantize(Decimal("0.0001")))


def safe_name(stock: Stock) -> str:
    return f"{stock.exchange.value}_{re.sub(r'[^A-Za-z0-9-]', '_', stock.symbol)}"


def demo_fill(db) -> list[str]:
    """Give labelled synthetic prices to active stocks that have no real price at all."""
    have = {sid for (sid,) in db.execute(select(StockPrice.stock_id).where(StockPrice.source != "demo").distinct())}
    stocks = [s for s in db.execute(select(Stock).where(Stock.is_active.is_(True))).scalars() if s.id not in have]
    if not stocks:
        return []
    today = datetime.now(timezone.utc).date()
    res = DemoProvider().fetch(stocks, today - timedelta(days=400), today)
    for s in stocks:
        upsert_prices(db, s.id, res.bars.get(s.id, []), "demo")
        refresh_snapshot(db, s.id)
    db.commit()
    return [s.symbol for s in stocks]


def purge_demo_where_real_exists(db) -> None:
    """Once a stock has real data, drop any earlier demo rows so they never mix."""
    real = select(StockPrice.stock_id).where(StockPrice.source != "demo").distinct()
    ids = [i for (i,) in db.execute(select(StockPrice.stock_id).where(StockPrice.source == "demo", StockPrice.stock_id.in_(real)).distinct())]
    if ids:
        db.execute(delete(StockPrice).where(StockPrice.source == "demo", StockPrice.stock_id.in_(ids)))
        db.execute(delete(DailyMarketSnapshot).where(DailyMarketSnapshot.stock_id.in_(ids)))
        for i in ids:
            refresh_snapshot(db, i)
        db.commit()


def export(out: Path, discovery: dict | None = None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    (out / "history").mkdir(exist_ok=True)
    with session_factory()() as db:
        stocks = list(db.execute(select(Stock).where(Stock.is_active.is_(True)).order_by(Stock.symbol)).scalars())
        snaps = latest_snapshots(db, [s.id for s in stocks])
        rows, sources = [], {}
        for s in stocks:
            sn = snaps.get(s.id)
            hist = list(
                db.execute(
                    select(StockPrice)
                    .where(StockPrice.stock_id == s.id)
                    .order_by(StockPrice.trade_date.desc())
                    .limit(HISTORY_DAYS * 5 // 7)
                ).scalars()
            )[::-1]
            source = hist[-1].source if hist else None
            sources[source or "none"] = sources.get(source or "none", 0) + 1
            rows.append(
                {
                    "id": s.id,
                    "symbol": s.symbol,
                    "exchange": s.exchange.value,
                    "company_name": s.company_name,
                    "currency": s.currency,
                    "sector": s.sector,
                    "isin": s.isin,
                    "is_active": s.is_active,
                    "market": s.market,
                    "source": source,
                    "quote": {
                        "snapshot_date": sn.snapshot_date.isoformat() if sn else None,
                        "latest_close": _s(sn.latest_close) if sn else None,
                        "previous_close": _s(sn.previous_close) if sn else None,
                        "change_points": _s(sn.change_points) if sn else None,
                        "change_percent": _s(sn.change_percent) if sn else None,
                    },
                }
            )
            # Compact columnar format keeps files small.
            (out / "history" / f"{safe_name(s)}.json").write_text(
                json.dumps(
                    {
                        "source": source,
                        "d": [p.trade_date.isoformat() for p in hist],
                        "o": [_s(p.open) for p in hist],
                        "h": [_s(p.high) for p in hist],
                        "l": [_s(p.low) for p in hist],
                        "c": [_s(p.close) for p in hist],
                        "v": [p.volume for p in hist],
                    },
                    separators=(",", ":"),
                )
            )
        markets = []
        for mkt, exs in (("IN", (Exchange.NSE,)), ("US", US_EXCHANGES)):
            mrows = [r for r in rows if r["exchange"] in {e.value for e in exs}]
            dates = [r["quote"]["snapshot_date"] for r in mrows if r["quote"]["snapshot_date"]]
            markets.append(
                {
                    "market": mkt,
                    "latest_trade_date": max(dates) if dates else None,
                    "stocks_with_data": len(dates),
                    "active_stocks": len(mrows),
                    "demo_stocks": sum(1 for r in mrows if r["source"] == "demo"),
                }
            )
        (out / "stocks.json").write_text(json.dumps(rows, separators=(",", ":")))
        meta = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "data_mode": "demo" if sources.get("demo") else "live",
            "sources": sources,
            "markets": markets,
            "nse_discovery": discovery,
        }
        (out / "meta.json").write_text(json.dumps(meta, indent=1))
        return meta


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--skip-ingest", action="store_true")
    args = p.parse_args()

    Base.metadata.create_all(get_engine())
    seed_stocks(DEFAULT_SEED)
    settings = get_settings()
    discovery: dict | None = None
    with session_factory()() as db:
        if not args.skip_ingest and settings.market_data_mode == "live":
            providers = build_providers(settings)
            markets = [m.strip().upper() for m in os.environ.get("INGEST_MARKETS", "IN,US").split(",") if m.strip()]
            for market in markets:
                if market == "IN" and settings.nse_auto_discover:
                    res = discover_nse_stocks(db, providers.india, settings.nse_auto_min_price)
                    discovery = {
                        "file_date": res.file_date.isoformat() if res.file_date else None,
                        "min_price": str(settings.nse_auto_min_price),
                        "eq_rows": res.eq_rows,
                        "eligible": res.eligible,
                        "added": len(res.added),
                        "skipped_funds": res.skipped_funds,
                        "deactivated_funds": len(res.deactivated),
                        "instrument_types": res.instrument_types,
                    }
                # Private companies are never fetched: they are always simulated.
                exchanges = (Exchange.NSE,) if market == "IN" else (Exchange.NASDAQ, Exchange.NYSE)
                active = {
                    s for (s,) in db.execute(
                        select(Stock.symbol).where(Stock.is_active.is_(True), Stock.exchange.in_(exchanges))
                    )
                }
                with_real = {
                    s for (s,) in db.execute(
                        select(Stock.symbol).join(StockPrice, StockPrice.stock_id == Stock.id)
                        .where(StockPrice.source != "demo", Stock.exchange.in_(exchanges)).distinct()
                    )
                }
                missing = sorted(active - with_real)
                run = None
                if missing:
                    # New stocks (or first run): load a year of history for just those symbols.
                    run = run_ingestion(
                        db, market=market, trigger="github-actions", backfill_days=400, symbols=missing, providers=providers
                    )
                    log.info("%s backfill of %d new stocks: %s ok=%s failed=%s",
                             market, len(missing), run.status, run.symbols_ok, run.symbols_failed)
                if len(missing) < len(active):
                    run = run_ingestion(db, market=market, trigger="github-actions", providers=providers)
                    log.info("%s daily update: %s ok=%s failed=%s", market, run.status, run.symbols_ok, run.symbols_failed)
                for sym, err in list(((run and run.errors) or {}).items())[:10]:
                    log.warning("  %s: %s", sym, err)
        purge_demo_where_real_exists(db)
        if os.environ.get("ALLOW_DEMO_FALLBACK", "true").lower() in {"1", "true", "yes"}:
            filled = demo_fill(db)
            if filled:
                log.warning("Simulated prices used for %d stocks without real data", len(filled))
    meta = export(args.out, discovery)
    log.info("Exported: %s", json.dumps(meta))


if __name__ == "__main__":
    main()
