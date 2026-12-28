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
import shutil
import time
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal
from pathlib import Path

from sqlalchemy import delete, select, text

from app import models  # noqa: F401
from app.cli import DEFAULT_SEED, seed_stocks
from app.db import Base, get_engine, session_factory
from app.config import get_settings
from app.ingestion.corporate_actions import actions_by_stock, adjust_bars, recompute_actions, refresh_known_splits
from app.ingestion.demo import HISTORY_START as DEMO_HISTORY_START
from app.ingestion.demo import DemoProvider
from app.ingestion.fx import export_fx
from app.ingestion.last_trade import export_last_trade
from app.ingestion.nse_discovery import discover_nse_stocks
from app.ingestion.nse_history import current_frontier, deep_backfill, thin_old_rows
from app.ingestion.service import build_providers, refresh_snapshot, run_ingestion, upsert_prices
from app.ingestion.yahoo import HISTORY_START as YAHOO_HISTORY_START
from app.ingestion.yahoo import has_yahoo_ticker
from app.models import US_EXCHANGES, DailyMarketSnapshot, Exchange, Stock, StockPrice
from app.repositories.market import latest_snapshots

log = logging.getLogger("export_static")
DAILY_DAYS = 730  # full daily OHLCV for ~2 years; one close per week before that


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
    cutoff = today - timedelta(days=DAILY_DAYS)
    res = DemoProvider().fetch(stocks, DEMO_HISTORY_START, today)
    for s in stocks:
        bars = res.bars.get(s.id, [])
        # Same shape as real data: daily for the recent window, the last day of each week before.
        week_last = {}
        for b in bars:
            if b.trade_date < cutoff:
                week_last[b.trade_date.isocalendar()[:2]] = b.trade_date
        keep = set(week_last.values())
        bars = [b for b in bars if b.trade_date >= cutoff or b.trade_date in keep]
        upsert_prices(db, s.id, bars, "demo")
        refresh_snapshot(db, s.id)
    db.commit()
    return [s.symbol for s in stocks]


def purge_replaced_sources(db) -> None:
    """Indexes that moved to Yahoo (e.g. SENSEX, once estimated from NIFTY): drop rows from the old source."""
    for s in db.execute(select(Stock).where(Stock.exchange == Exchange.INDEX)).scalars():
        if not has_yahoo_ticker(s):
            continue
        has_yahoo = db.execute(
            select(StockPrice.id).where(StockPrice.stock_id == s.id, StockPrice.source == "yahoo").limit(1)
        ).first()
        if has_yahoo:
            n = db.execute(delete(StockPrice).where(StockPrice.stock_id == s.id, StockPrice.source != "yahoo")).rowcount
            if n:
                log.info("%s: removed %d rows from its previous source", s.symbol, n)
                refresh_snapshot(db, s.id)
    db.commit()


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


def _num(v: Decimal | None):
    """Decimal -> compact JSON number (prices have at most 4 decimals)."""
    if v is None:
        return None
    f = float(v.quantize(Decimal("0.0001")))
    return int(f) if f.is_integer() else f


MAX_HISTORY_GAP = timedelta(days=370)


def drop_stale_fragments(bars):
    """Keep only the history after the last gap of more than a year.

    Some rarely traded stocks have a few rows from decades ago and then nothing until recently
    (Hawkins Cookers: 2000, then 2026). A chart would draw one straight line across the hole,
    and splits inside it cannot be detected, so the old fragment is left out.
    """
    start = 0
    for i in range(1, len(bars)):
        if bars[i].d - bars[i - 1].d > MAX_HISTORY_GAP:
            start = i
    return bars[start:]


def history_payload(bars, source: str | None, daily_from: date) -> dict:
    """Compact history file: weekly closes before ``daily_from``, daily OHLCV after.

    d0 = first date, dd = day gaps between rows, c = closes (all rows);
    o/h/l/v cover only the daily tail, which starts at row index ``n``.
    """
    n = next((i for i, b in enumerate(bars) if b.d >= daily_from), len(bars))
    dd, prev = [], None
    for b in bars:
        dd.append(0 if prev is None else (b.d - prev).days)
        prev = b.d
    tail = bars[n:]
    return {
        "source": source,
        "d0": bars[0].d.isoformat() if bars else None,
        "dd": dd,
        "c": [_num(b.c) for b in bars],
        "n": n,
        "o": [_num(b.o) for b in tail],
        "h": [_num(b.h) for b in tail],
        "l": [_num(b.l) for b in tail],
        "v": [b.v for b in tail],
    }


def export_intraday(out: Path, settings, budget_seconds: float, workers: int = 3) -> set[int]:
    """Write 5-minute closes of each stock's latest session (for the 1-day chart).

    Most important first (indexes, U.S. stocks, then NSE stocks by traded value), until the
    time budget runs out or Yahoo starts refusing. Returns the ids of stocks that got a file.
    """
    from concurrent.futures import ThreadPoolExecutor

    from app.ingestion.http import CachedHttpClient
    from app.ingestion.nse import BROWSER_HEADERS
    from app.ingestion.yahoo import YahooChartProvider

    d = out / "intraday"
    if d.exists():
        shutil.rmtree(d)
    d.mkdir(parents=True)
    with session_factory()() as db:
        stocks = list(db.execute(select(Stock).where(Stock.is_active.is_(True))).scalars())
        snaps = latest_snapshots(db, [s.id for s in stocks])
        last = {
            sid: (c or 0) * (v or 0)
            for sid, c, v in db.execute(
                select(StockPrice.stock_id, StockPrice.close, StockPrice.volume)
                .join(DailyMarketSnapshot, (DailyMarketSnapshot.stock_id == StockPrice.stock_id)
                      & (DailyMarketSnapshot.snapshot_date == StockPrice.trade_date))
                .where(StockPrice.source != "demo")
            )
        }
    todo = [s for s in stocks if s.id in last and snaps.get(s.id)]
    rank = {Exchange.INDEX: 0, Exchange.NASDAQ: 1, Exchange.NYSE: 1, Exchange.NSE: 2}
    todo.sort(key=lambda s: (rank.get(s.exchange, 3), -float(last[s.id])))
    t0 = time.monotonic()
    state = {"fail_streak": 0}
    done: set[int] = set()

    def work(chunk: list[Stock]) -> None:
        client = CachedHttpClient(
            settings.data_cache_dir, settings.http_timeout_seconds, 1,
            headers={"User-Agent": BROWSER_HEADERS["User-Agent"], "Accept": "application/json"},
        )
        yahoo = YahooChartProvider(client, settings.yahoo_base_url, min_interval=0.3)
        for s in chunk:
            if time.monotonic() - t0 > budget_seconds or state["fail_streak"] > 40:
                return
            try:
                payload = yahoo.intraday(s, snaps[s.id].snapshot_date)
                state["fail_streak"] = 0
            except Exception:
                state["fail_streak"] += 1
                continue
            if payload:
                (d / f"{safe_name(s)}.json").write_text(json.dumps(payload, separators=(",", ":")))
                done.add(s.id)

    with ThreadPoolExecutor(workers) as pool:
        list(pool.map(work, [todo[i::workers] for i in range(workers)]))
    log.info("intraday: %d of %d stocks in %.0fs", len(done), len(todo), time.monotonic() - t0)
    return done


def export(out: Path, discovery: dict | None = None, history: dict | None = None, intraday: set[int] | None = None) -> dict:
    out.mkdir(parents=True, exist_ok=True)
    hist_dir = out / "history"
    if hist_dir.exists():
        shutil.rmtree(hist_dir)
    hist_dir.mkdir()
    today = datetime.now(timezone.utc).date()
    daily_from = today - timedelta(days=DAILY_DAYS)
    actions_since = today - timedelta(days=3 * 366)
    with session_factory()() as db:
        stocks = list(db.execute(select(Stock).where(Stock.is_active.is_(True)).order_by(Stock.symbol)).scalars())
        snaps = latest_snapshots(db, [s.id for s in stocks])
        all_actions = actions_by_stock(db)
        rows, sources = [], {}
        for s in stocks:
            sn = snaps.get(s.id)
            raw = list(
                db.execute(select(StockPrice).where(StockPrice.stock_id == s.id).order_by(StockPrice.trade_date)).scalars()
            )
            acts = all_actions.get(s.id, [])
            # NSE rows are raw and get back-adjusted; Yahoo rows (U.S.) arrive adjusted already.
            bars = drop_stale_fragments(adjust_bars(raw, acts if s.exchange == Exchange.NSE else []))
            source = raw[-1].source if raw else None
            sources[source or "none"] = sources.get(source or "none", 0) + 1
            row = {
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
                "first_date": bars[0].d.isoformat() if bars else None,
                "quote": {
                    "snapshot_date": sn.snapshot_date.isoformat() if sn else None,
                    "latest_close": _s(sn.latest_close) if sn else None,
                    "previous_close": _s(sn.previous_close) if sn else None,
                    "change_points": _s(sn.change_points) if sn else None,
                    "change_percent": _s(sn.change_percent) if sn else None,
                },
            }
            recent = [[d.isoformat(), str(r)] for d, r in acts if d >= actions_since]
            if recent:
                # The static app rescales holdings bought before these ex-dates.
                row["actions"] = recent
            if intraday and s.id in intraday:
                row["intraday"] = True
            if s.provider_symbol and s.provider_symbol.startswith("DERIVED:"):
                row["derived_from"] = s.provider_symbol.split(":")[1].split("|")[0]
            rows.append(row)
            (hist_dir / f"{safe_name(s)}.json").write_text(
                json.dumps(history_payload(bars, source, daily_from), separators=(",", ":"))
            )
        markets = []
        groups = (
            ("IN", lambda r: r["exchange"] == "NSE"),
            ("US", lambda r: r["exchange"] in {e.value for e in US_EXCHANGES}),
            ("INDEX", lambda r: r["exchange"] == "INDEX"),
        )
        for mkt, pred in groups:
            mrows = [r for r in rows if pred(r)]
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
        # Stocks removed from the app (e.g. private companies, funds): the static app
        # closes any open position in them at this last price, crediting the points back.
        retired = []
        for s in db.execute(select(Stock).where(Stock.is_active.is_(False))).scalars():
            last = db.execute(
                select(StockPrice).where(StockPrice.stock_id == s.id).order_by(StockPrice.trade_date.desc()).limit(1)
            ).scalar_one_or_none()
            if last is not None:
                retired.append({"exchange": s.exchange.value, "symbol": s.symbol, "company_name": s.company_name,
                                "last_close": _s(last.close), "date": last.trade_date.isoformat()})
        (out / "retired.json").write_text(json.dumps(retired, separators=(",", ":")))
        firsts = [r["first_date"] for r in rows if r["exchange"] == "NSE" and r["first_date"]]
        meta = {
            "generated_at": datetime.now(timezone.utc).isoformat(),
            "data_mode": "demo" if sources.get("demo") else "live",
            "sources": sources,
            "markets": markets,
            "nse_discovery": discovery,
            "history": {
                **(history or {}),
                "earliest_nse_date": min(firsts) if firsts else None,
                "corporate_actions": sum(len(v) for v in all_actions.values()),
            },
        }
        (out / "meta.json").write_text(json.dumps(meta, indent=1))
        return meta


def ensure_columns() -> None:
    """Add columns introduced after a cached SQLite database was created."""
    engine = get_engine()
    if engine.dialect.name != "sqlite":
        return
    wanted = {"stock_prices": {"prev_close": "NUMERIC(20, 4)"}, "holdings": {"adjusted_through": "DATE"}}
    with engine.begin() as conn:
        for table, cols in wanted.items():
            have = {r[1] for r in conn.execute(text(f"PRAGMA table_info({table})"))}
            for col, typ in cols.items():
                if have and col not in have:
                    conn.execute(text(f"ALTER TABLE {table} ADD COLUMN {col} {typ}"))


def main() -> None:
    logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")
    p = argparse.ArgumentParser()
    p.add_argument("--out", type=Path, required=True)
    p.add_argument("--skip-ingest", action="store_true")
    args = p.parse_args()

    Base.metadata.create_all(get_engine())
    ensure_columns()
    seed_stocks(DEFAULT_SEED)
    settings = get_settings()
    discovery: dict | None = None
    history: dict | None = None
    deep_minutes = float(os.environ.get("DEEP_BACKFILL_MINUTES", "30"))
    with session_factory()() as db:
        if not args.skip_ingest and settings.market_data_mode == "live":
            providers = build_providers(settings)
            markets = [m.strip().upper() for m in os.environ.get("INGEST_MARKETS", "IN,US").split(",") if m.strip()]
            for market in markets:
                if market == "IN" and settings.nse_auto_discover:
                    res = discover_nse_stocks(
                        db, providers.india, settings.nse_auto_min_price,
                        seen_path=Path(settings.data_cache_dir) / "nse_seen_symbols.json",
                    )
                    discovery = {
                        "file_date": res.file_date.isoformat() if res.file_date else None,
                        "min_price": str(settings.nse_auto_min_price),
                        "eq_rows": res.eq_rows,
                        "eligible": res.eligible,
                        "added": len(res.added),
                        "new_listings": res.new_listings,
                        "skipped_funds": res.skipped_funds,
                        "deactivated_funds": len(res.deactivated),
                        "instrument_types": res.instrument_types,
                    }
                wanted = list(db.execute(select(Stock).where(Stock.is_active.is_(True))).scalars())
                if market == "IN":
                    wanted = [s for s in wanted if s.exchange == Exchange.NSE]
                else:  # U.S. stocks and the indexes that also come from Yahoo
                    wanted = [s for s in wanted if s.exchange in US_EXCHANGES or has_yahoo_ticker(s)]
                real_source = "nse_bhavcopy" if market == "IN" else "yahoo"
                with_real = {
                    i for (i,) in db.execute(select(StockPrice.stock_id).where(StockPrice.source == real_source).distinct())
                }
                missing = sorted(s.symbol for s in wanted if s.id not in with_real)
                deep = market == "IN" and deep_minutes > 0
                if deep and current_frontier(db) is None:
                    missing = []  # first run: the deep backfill below loads everything
                run = None
                if missing:
                    # New stocks: about a year for NSE (the deep backfill adds older years),
                    # the full history back to 2000 from Yahoo.
                    days = 400 if market == "IN" else (date.today() - YAHOO_HISTORY_START).days + 3
                    run = run_ingestion(
                        db, market=market, trigger="github-actions", backfill_days=days, symbols=missing, providers=providers
                    )
                    log.info("%s backfill of %d new stocks: %s ok=%s failed=%s",
                             market, len(missing), run.status, run.symbols_ok, run.symbols_failed)
                run = run_ingestion(db, market=market, trigger="github-actions", providers=providers)
                log.info("%s daily update: %s ok=%s failed=%s", market, run.status, run.symbols_ok, run.symbols_failed)
                for sym, err in list((run.errors or {}).items())[:10]:
                    log.warning("  %s: %s", sym, err)
                if deep:
                    t = time.monotonic()
                    result = deep_backfill(
                        db, providers.india, providers.india_index,
                        budget_seconds=deep_minutes * 60, daily_days=DAILY_DAYS,
                    )
                    history = result.as_dict()
                    for i in [s.id for s in db.execute(select(Stock).where(Stock.exchange == Exchange.INDEX)).scalars()]:
                        refresh_snapshot(db, i)
                    db.commit()
                    log.info("deep history: %s in %.0fs", history, time.monotonic() - t)
            # Old rows (NSE deep history, Yahoo's full histories) are kept as one close per week.
            thinned = thin_old_rows(db, datetime.now(timezone.utc).date() - timedelta(days=DAILY_DAYS))
            log.info("thinned %d old daily rows", thinned)
            purge_replaced_sources(db)
            yahoo = next((p for p in (providers.world_index, providers.us) if hasattr(p, "splits")), None)
            if yahoo and "IN" in markets and os.environ.get("YAHOO_SPLITS", "true").lower() in {"1", "true", "yes"}:
                try:
                    refresh_known_splits(
                        db, yahoo, settings.data_cache_dir,
                        budget_seconds=float(os.environ.get("YAHOO_SPLITS_MINUTES", "6")) * 60,
                    )
                except Exception:
                    log.exception("Yahoo split lookup failed; using price-gap detection only")
        added, removed = recompute_actions(db)
        log.info("corporate actions: %d added, %d removed", added, removed)
        if added or removed:
            for (i,) in db.execute(select(Stock.id).where(Stock.exchange == Exchange.NSE)):
                refresh_snapshot(db, i)
            db.commit()
        purge_demo_where_real_exists(db)
        if os.environ.get("ALLOW_DEMO_FALLBACK", "true").lower() in {"1", "true", "yes"}:
            filled = demo_fill(db)
            if filled:
                log.warning("Simulated prices used for %d stocks without real data", len(filled))
    if get_engine().dialect.name == "sqlite":
        with get_engine().connect() as conn:
            conn.exec_driver_sql("VACUUM")
    intraday: set[int] = set()
    minutes = float(os.environ.get("INTRADAY_MINUTES", "8"))
    if not args.skip_ingest and settings.market_data_mode == "live" and minutes > 0:
        try:
            intraday = export_intraday(args.out, settings, minutes * 60)
        except Exception:
            log.exception("intraday export failed")
    meta = export(args.out, discovery, history, intraday)
    # Exchange rates into INR for every non-INR currency in the app (the balance is in INR).
    with session_factory()() as db:
        currencies = {c for (c,) in db.execute(select(Stock.currency).where(Stock.is_active.is_(True)).distinct())}
        nse_symbols = {sym for (sym,) in db.execute(select(Stock.symbol).where(Stock.exchange == Exchange.NSE))}
    fx_provider = nse_provider = None
    if not args.skip_ingest and settings.market_data_mode == "live":
        providers = build_providers(settings)
        fx_provider = next((p for p in (providers.us, providers.world_index) if hasattr(p, "_get")), None)
        nse_provider = providers.india if hasattr(providers.india, "_download") else None
    fx = export_fx(args.out, fx_provider, currencies, Path(settings.data_cache_dir))
    log.info("FX rates: %s", {k: v["rate"] for k, v in fx["rates"].items()})
    # Last traded prices for the latest NSE day, shown next to the official close.
    in_day = next((m["latest_trade_date"] for m in meta.get("markets", []) if m["market"] == "IN"), None)
    lt = export_last_trade(args.out, nse_provider, date.fromisoformat(in_day) if in_day else None, Path(settings.data_cache_dir), nse_symbols)
    log.info("last traded prices: %d for %s", len(lt["prices"]), lt["date"])
    log.info("Exported: %s", json.dumps({k: v for k, v in meta.items() if k != "sources"}))


if __name__ == "__main__":
    main()
