"""Daily ingestion orchestration.

The service is deliberately framework-free: it takes a SQLAlchemy Session and
a set of providers, so it can be driven by APScheduler (local), cron, Celery
beat or a cloud scheduler by calling :func:`run_ingestion`.

Idempotency: prices are upserted on (stock_id, trade_date) and snapshots on
(stock_id, snapshot_date), so running the job any number of times for the same
date never creates duplicates.
"""
from __future__ import annotations

import logging
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from zoneinfo import ZoneInfo

from sqlalchemy import select
from sqlalchemy.dialects import postgresql, sqlite
from sqlalchemy.orm import Session

from app.config import Settings, get_settings
from app.ingestion.base import DailyBar, FetchResult, PriceProvider
from app.ingestion.corporate_actions import recompute_actions, record_action, record_market_days
from app.models import US_EXCHANGES, CorporateAction, DailyMarketSnapshot, Exchange, IngestionRun, Stock, StockPrice

log = logging.getLogger(__name__)

DAILY_LOOKBACK_DAYS = 7  # re-check the last week so a missed run self-heals


@dataclass
class Providers:
    india: PriceProvider
    us: PriceProvider
    india_index: PriceProvider | None = None
    world_index: PriceProvider | None = None  # non-INR indexes (KOSPI, S&P 500...); simulated if None


def build_providers(settings: Settings | None = None) -> Providers:
    settings = settings or get_settings()
    if settings.market_data_mode == "demo":
        if settings.is_production:
            raise RuntimeError("Demo market data is disabled in production")
        from app.ingestion.demo import DemoProvider

        demo = DemoProvider()
        return Providers(india=demo, us=demo, india_index=demo)

    from app.ingestion.alphavantage import AlphaVantageProvider
    from app.ingestion.http import CachedHttpClient
    from app.ingestion.nse import BROWSER_HEADERS, NSEBhavcopyProvider
    from app.ingestion.nse_index import NSEIndexProvider

    cache = settings.data_cache_dir
    nse_client = CachedHttpClient(
        cache / "nse", settings.http_timeout_seconds, settings.http_max_retries, headers=BROWSER_HEADERS
    )
    from app.ingestion.yahoo import YahooChartProvider

    web_client = CachedHttpClient(
        cache, settings.http_timeout_seconds, settings.http_max_retries,
        headers={"User-Agent": BROWSER_HEADERS["User-Agent"], "Accept": "application/json"},
    )
    yahoo = YahooChartProvider(web_client, settings.yahoo_base_url, settings.yahoo_min_interval_seconds)
    if settings.us_data_source == "alpha_vantage":
        av_client = CachedHttpClient(cache, settings.http_timeout_seconds, settings.http_max_retries)
        us: PriceProvider = AlphaVantageProvider(
            av_client,
            settings.alpha_vantage_api_key,
            settings.alpha_vantage_base_url,
            settings.alpha_vantage_min_interval_seconds,
            settings.alpha_vantage_daily_limit,
            settings.alpha_vantage_full_history,
        )
    else:
        us = yahoo
    return Providers(
        india=NSEBhavcopyProvider(nse_client, settings.nse_archive_base_url),
        india_index=NSEIndexProvider(nse_client, settings.nse_archive_base_url),
        us=us,
        world_index=yahoo,
    )


# --------------------------------------------------------------------------- upserts
def _insert_for(session: Session):
    name = session.get_bind().dialect.name
    if name == "postgresql":
        return postgresql.insert
    if name == "sqlite":
        return sqlite.insert
    raise RuntimeError(f"Unsupported dialect for upsert: {name}")


def upsert_prices(session: Session, stock_id: int, bars: Iterable[DailyBar], source: str) -> int:
    rows = [
        {
            "stock_id": stock_id,
            "trade_date": b.trade_date,
            "open": b.open,
            "high": b.high,
            "low": b.low,
            "close": b.close,
            "volume": b.volume,
            "prev_close": b.prev_close,
            "source": source,
            "created_at": datetime.now(timezone.utc),
        }
        for b in bars
    ]
    if not rows:
        return 0
    insert = _insert_for(session)
    written = 0
    for i in range(0, len(rows), 1000):
        stmt = insert(StockPrice).values(rows[i : i + 1000])
        stmt = stmt.on_conflict_do_update(
            index_elements=["stock_id", "trade_date"],
            set_={k: stmt.excluded[k] for k in ("open", "high", "low", "close", "volume", "prev_close", "source")},
        )
        session.execute(stmt)
        written += len(rows[i : i + 1000])
    return written


def refresh_snapshot(session: Session, stock_id: int) -> DailyMarketSnapshot | None:
    """Upsert the snapshot for the stock's latest trading date from stored prices.

    If no new trading day was ingested, this simply re-derives the same snapshot,
    so the latest available close is retained. On the ex-date of a split or bonus
    the previous close is adjusted, so the day shows the real move, not a crash.
    """
    last_two = session.execute(
        select(StockPrice.trade_date, StockPrice.close, StockPrice.prev_close)
        .where(StockPrice.stock_id == stock_id)
        .order_by(StockPrice.trade_date.desc())
        .limit(2)
    ).all()
    if not last_two:
        return None
    latest_date, latest_close, reported_prev = last_two[0]
    prev_close = last_two[1][1] if len(last_two) > 1 else reported_prev
    ratio = session.execute(
        select(CorporateAction.ratio).where(CorporateAction.stock_id == stock_id, CorporateAction.ex_date == latest_date)
    ).scalar_one_or_none()
    if prev_close is not None and ratio is not None:
        prev_close = (prev_close * ratio).quantize(Decimal("0.0001"), ROUND_HALF_UP)
    change = pct = None
    if prev_close is not None:
        change = (latest_close - prev_close).quantize(Decimal("0.0001"), ROUND_HALF_UP)
        if prev_close != 0:
            pct = (change / prev_close * 100).quantize(Decimal("0.0001"), ROUND_HALF_UP)

    insert = _insert_for(session)
    values = {
        "stock_id": stock_id,
        "snapshot_date": latest_date,
        "latest_close": latest_close,
        "previous_close": prev_close,
        "change_points": change,
        "change_percent": pct,
        "updated_at": datetime.now(timezone.utc),
    }
    stmt = insert(DailyMarketSnapshot).values(values)
    stmt = stmt.on_conflict_do_update(
        index_elements=["stock_id", "snapshot_date"],
        set_={k: stmt.excluded[k] for k in ("latest_close", "previous_close", "change_points", "change_percent", "updated_at")},
    )
    session.execute(stmt)
    return session.execute(
        select(DailyMarketSnapshot).where(
            DailyMarketSnapshot.stock_id == stock_id, DailyMarketSnapshot.snapshot_date == latest_date
        )
    ).scalar_one()


# --------------------------------------------------------------------------- orchestration
def market_today(market: str, settings: Settings) -> date:
    tz = settings.nse_timezone if market == "IN" else settings.us_timezone
    return datetime.now(ZoneInfo(tz)).date()


def run_ingestion(
    session: Session,
    market: str = "ALL",
    trigger: str = "manual",
    start: date | None = None,
    end: date | None = None,
    backfill_days: int | None = None,
    providers: Providers | None = None,
    settings: Settings | None = None,
    symbols: list[str] | None = None,
    run_id: int | None = None,
) -> IngestionRun:
    """Fetch EOD bars for every active stock in ``market`` and update snapshots.

    market: "ALL" | "IN" | "US". A failure for one symbol is recorded in
    ``IngestionRun.errors`` and processing continues with the rest.
    """
    settings = settings or get_settings()
    market = market.upper()
    if market not in {"ALL", "IN", "US"}:
        raise ValueError("market must be ALL, IN or US")
    providers = providers or build_providers(settings)

    run = session.get(IngestionRun, run_id) if run_id else None
    if run is None:
        run = IngestionRun(trigger=trigger, market=market, status="running", errors={})
        session.add(run)
    run.status = "running"
    session.commit()

    errors: dict[str, str] = {}
    notes: list[str] = []
    rows_written = ok = 0
    from app.ingestion.demo import DemoProvider
    from app.ingestion.yahoo import has_yahoo_ticker

    sim = DemoProvider()
    any_stock = lambda s: True  # noqa: E731
    # (market, provider, exchanges, filter)
    groups: list[tuple[str, PriceProvider, tuple[Exchange, ...], object]] = []
    if market in {"ALL", "IN"}:
        groups.append(("IN", providers.india, (Exchange.NSE,), any_stock))
        # NSE indexes (NIFTY 50, Bank, IT...) from NSE's daily index file.
        groups.append(("IN", providers.india_index or sim, (Exchange.INDEX,),
                       lambda s: s.currency == "INR" and not has_yahoo_ticker(s)))
    if market in {"ALL", "US"}:
        groups.append(("US", providers.us, US_EXCHANGES, any_stock))
        # Indexes with a Yahoo ticker (S&P 500, KOSPI, SENSEX...); the rest are simulated.
        groups.append(("US", providers.world_index or sim, (Exchange.INDEX,), has_yahoo_ticker))
        groups.append(("US", sim, (Exchange.INDEX,), lambda s: s.currency != "INR" and not has_yahoo_ticker(s)))

    try:
        for mkt, provider, exchanges, keep in groups:
            q = select(Stock).where(Stock.is_active.is_(True), Stock.exchange.in_(exchanges)).order_by(Stock.symbol)
            if symbols:
                q = q.where(Stock.symbol.in_([s.upper() for s in symbols]))
            stocks = [s for s in session.execute(q).scalars() if keep(s)]
            if not stocks:
                continue
            g_end = end or market_today(mkt, settings)
            days = backfill_days if backfill_days is not None else DAILY_LOOKBACK_DAYS
            g_start = start or (g_end - timedelta(days=days))
            log.info("Ingesting %d %s stocks from %s to %s via %s", len(stocks), mkt, g_start, g_end, provider.name)

            try:
                result: FetchResult = provider.fetch(stocks, g_start, g_end)
            except Exception as exc:  # provider blew up entirely: mark all its symbols failed
                log.exception("provider %s failed", provider.name)
                for s in stocks:
                    errors[s.symbol] = f"provider failure: {exc}"[:500]
                continue

            notes.extend(result.notes[:50])
            if result.market_days and exchanges == (Exchange.NSE,):
                record_market_days(session, "NSE", result.market_days)
            for stock in stocks:
                if stock.id in result.isin:
                    stock.isin = result.isin[stock.id]
                bars = result.bars.get(stock.id, [])
                err = result.errors.get(stock.symbol)
                try:
                    with session.begin_nested():
                        rows_written += upsert_prices(session, stock.id, bars, provider.name)
                        for ex_date, ratio in result.actions.get(stock.id, []):
                            record_action(session, stock.id, ex_date, ratio)
                        refresh_snapshot(session, stock.id)
                except Exception as exc:
                    log.exception("storing prices failed for %s", stock.symbol)
                    err = f"db error: {exc}"[:500]
                if err:
                    errors[stock.symbol] = err
                    log.warning("ingestion error for %s: %s", stock.symbol, err)
                else:
                    ok += 1
            if exchanges == (Exchange.NSE,):
                try:
                    session.commit()
                    n, _ = recompute_actions(session)
                    if n:
                        for stock in stocks:
                            refresh_snapshot(session, stock.id)
                        notes.append(f"{n} corporate action(s) detected (splits/bonuses)")
                except Exception:
                    log.exception("corporate action detection failed")
            session.commit()

        run.status = "success" if not errors else ("failed" if ok == 0 else "partial")
    except Exception as exc:
        session.rollback()
        log.exception("ingestion run crashed")
        run.status = "failed"
        notes.append(f"crash: {exc}")
    run.rows_written = rows_written
    run.symbols_ok = ok
    run.symbols_failed = len(errors)
    run.errors = errors or None
    run.message = "\n".join(notes[-50:]) or None
    run.finished_at = datetime.now(timezone.utc)
    session.add(run)
    session.commit()
    log.info("Ingestion run %s finished: %s (%d ok, %d failed, %d rows)", run.id, run.status, ok, len(errors), rows_written)
    return run
