"""Deep, resumable NSE history backfill (back to 2000) with corporate-action detection.

Walks NSE's daily bhavcopy archive *backwards*, one trading day at a time, from
the earliest day already processed (the "frontier") towards ``start``. Each run
stops after a time budget and the next run continues where it stopped, so a
20-year history fills in over a few scheduled runs without hammering NSE.

For every stock it keeps the next-newer row in memory, so each pair of
consecutive trading days is compared exactly once:

    ratio = prev_close reported on the newer day / close of the older day

and a ratio away from 1.0 is recorded as a corporate action (split, bonus,
demerger...). Symbol renames are followed through the ISIN, and face-value
splits (which change the ISIN but keep the symbol) through the symbol; an old
row whose ISIN belongs to a different issuer is never attached to a stock.

Storage stays small: rows older than ``daily_days`` are thinned to one row per
week (see :func:`thin_old_rows`) once their corporate actions are known.
"""
from __future__ import annotations

import logging
import time
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.ingestion.corporate_actions import action_ratio, is_marketwide, record_action, record_market_days
from app.ingestion.nse import NSEBhavcopyProvider, parse_bhavcopy
from app.ingestion.nse_index import NSEIndexProvider, bar_for
from app.models import Exchange, MarketDay, Stock, StockPrice

log = logging.getLogger(__name__)

HISTORY_START = date(2000, 1, 3)


@dataclass
class BackfillResult:
    frontier: date | None = None
    days_checked: int = 0
    files: int = 0
    index_files: int = 0
    rows: int = 0
    actions: int = 0
    done: bool = False
    stopped_by: str = ""
    errors: list[str] = field(default_factory=list)

    def as_dict(self) -> dict:
        return {
            "frontier": self.frontier.isoformat() if self.frontier else None,
            "days_checked": self.days_checked,
            "files": self.files,
            "index_files": self.index_files,
            "rows": self.rows,
            "actions": self.actions,
            "done": self.done,
            "stopped_by": self.stopped_by,
            "errors": self.errors[-5:],
        }


def _issuer(isin: str | None) -> str | None:
    # INE030A01027 -> "INE030A": country + issuer type + issuer code. Splits change only the tail.
    return isin[:7] if isin and len(isin) >= 7 else None


def current_frontier(db: Session) -> date | None:
    return db.execute(select(func.min(MarketDay.day)).where(MarketDay.exchange == "NSE")).scalar_one()


def _upsert_rows(db: Session, rows: list[dict]) -> None:
    from app.ingestion.service import _insert_for

    if not rows:
        return
    insert = _insert_for(db)
    for i in range(0, len(rows), 1000):
        stmt = insert(StockPrice).values(rows[i : i + 1000])
        stmt = stmt.on_conflict_do_update(
            index_elements=["stock_id", "trade_date"],
            set_={k: stmt.excluded[k] for k in ("open", "high", "low", "close", "volume", "prev_close", "source")},
        )
        db.execute(stmt)


def deep_backfill(
    db: Session,
    provider: NSEBhavcopyProvider,
    index_provider: NSEIndexProvider | None,
    *,
    start: date = HISTORY_START,
    budget_seconds: float = 1800,
    daily_days: int = 730,
    today: date | None = None,
) -> BackfillResult:
    t0 = time.monotonic()
    today = today or date.today()
    res = BackfillResult()
    stocks = list(db.execute(select(Stock).where(Stock.is_active.is_(True), Stock.exchange == Exchange.NSE)).scalars())
    indexes = list(
        db.execute(
            select(Stock).where(Stock.is_active.is_(True), Stock.exchange == Exchange.INDEX, Stock.currency == "INR")
        ).scalars()
    )
    # Start from yesterday: today's file may not be published yet (a 404 must not read as a holiday).
    frontier = current_frontier(db) or today
    res.frontier = frontier
    if frontier <= start:
        res.done = True
        return res

    # Next-newer known row per stock: (date, reported prev_close).
    nxt: dict[int, tuple[date, object]] = {}
    sub = (
        select(StockPrice.stock_id, func.min(StockPrice.trade_date).label("d"))
        .where(StockPrice.trade_date >= frontier)
        .group_by(StockPrice.stock_id)
        .subquery()
    )
    for sid, d, pc in db.execute(
        select(StockPrice.stock_id, StockPrice.trade_date, StockPrice.prev_close).join(
            sub, (sub.c.stock_id == StockPrice.stock_id) & (sub.c.d == StockPrice.trade_date)
        )
    ):
        nxt[sid] = (d, pc)

    # Identity of each stock as we walk back in time.
    cur_symbol = {s.id: (s.provider_symbol or s.symbol).upper() for s in stocks}
    cur_isin = {s.id: s.isin for s in stocks}
    issuer = {s.id: _issuer(s.isin) for s in stocks}
    weeks_with_index: set[tuple[int, int]] = set()
    daily_cutoff = today - timedelta(days=daily_days)
    now = datetime.now(timezone.utc)

    d = frontier - timedelta(days=1)
    pending_days: dict[date, str] = {}
    while d >= start:
        if time.monotonic() - t0 > budget_seconds:
            res.stopped_by = "time budget"
            break
        try:
            content = provider._download(d)  # weekends too: NSE sometimes holds special sessions
        except Exception as exc:  # network trouble: stop here, the next run retries this day
            res.errors.append(f"{d}: {exc}")
            res.stopped_by = "download error"
            break
        res.days_checked += 1
        if content is None:
            pending_days[d] = "holiday"
        else:
            try:
                rows = parse_bhavcopy(content, d)
            except Exception as exc:
                res.errors.append(f"{d}: unparseable ({exc})")
                rows = {}
            res.files += 1
            by_isin = {r["isin"]: r for r in rows.values() if r["isin"]}
            out = []
            candidates: list[tuple[int, date, object]] = []
            compared = 0
            for s in stocks:
                row = rows.get(cur_symbol[s.id])
                if row is not None and issuer[s.id] and row["isin"] and _issuer(row["isin"]) != issuer[s.id]:
                    row = None  # same ticker, different company (symbol reused)
                if row is None and cur_isin[s.id]:
                    row = by_isin.get(cur_isin[s.id])
                    if row is not None:
                        cur_symbol[s.id] = row["symbol"]  # followed a rename backwards
                if row is None:
                    continue
                if row["isin"]:
                    cur_isin[s.id] = row["isin"]
                    issuer[s.id] = issuer[s.id] or _issuer(row["isin"])
                newer = nxt.get(s.id)
                if newer is not None:
                    compared += 1
                    r = action_ratio(newer[1], row["close"])
                    if r is not None:
                        candidates.append((s.id, newer[0], r))
                nxt[s.id] = (d, row["prev_close"])
                out.append(
                    {
                        "stock_id": s.id,
                        "trade_date": d,
                        "open": row["open"],
                        "high": row["high"],
                        "low": row["low"],
                        "close": row["close"],
                        "volume": row["volume"],
                        "prev_close": row["prev_close"],
                        "source": provider.name,
                        "created_at": now,
                    }
                )
            if is_marketwide(len(candidates), compared):
                res.errors.append(f"{d}: {len(candidates)}/{compared} stocks jumped at once; ignored (missed session?)")
            else:
                for sid, ex, r in candidates:
                    if record_action(db, sid, ex, r):
                        res.actions += 1
            # Indexes: every day in the recent window, one close per week before it.
            week = d.isocalendar()[:2]
            if index_provider and indexes and (d >= daily_cutoff or week not in weeks_with_index):
                try:
                    irows = index_provider.download(d)
                except Exception as exc:
                    irows = None
                    res.errors.append(f"{d} indices: {exc}")
                if irows:
                    res.index_files += 1
                    weeks_with_index.add(week)
                    for ix in indexes:
                        b = bar_for(ix, irows)
                        if b is not None:
                            out.append(
                                {
                                    "stock_id": ix.id, "trade_date": d, "open": b.open, "high": b.high, "low": b.low,
                                    "close": b.close, "volume": b.volume, "prev_close": b.prev_close,
                                    "source": index_provider.name, "created_at": now,
                                }
                            )
            _upsert_rows(db, out)
            res.rows += len(out)
            pending_days[d] = "ok"
        res.frontier = d
        if len(pending_days) >= 20:
            record_market_days(db, "NSE", pending_days)
            pending_days = {}
            db.commit()
        d -= timedelta(days=1)
    else:
        res.done = True
        res.stopped_by = "reached start"
    record_market_days(db, "NSE", pending_days)
    db.commit()
    log.info("deep backfill: %s", res.as_dict())
    return res


def thin_old_rows(db: Session, cutoff: date) -> int:
    """Keep one row per ISO week (the last) for rows older than ``cutoff``.

    Each stock's oldest row is always kept: the next backfill run needs its
    reported previous close to detect a corporate action on that boundary.
    Only call this after corporate actions for the range have been detected.
    """
    deleted = 0
    ids = [i for (i,) in db.execute(select(StockPrice.stock_id).where(StockPrice.trade_date < cutoff).distinct())]
    for sid in ids:
        rows = db.execute(
            select(StockPrice.id, StockPrice.trade_date)
            .where(StockPrice.stock_id == sid, StockPrice.trade_date < cutoff)
            .order_by(StockPrice.trade_date)
        ).all()
        if len(rows) < 2:
            continue
        keep = {rows[0][0]}
        last_in_week: dict[tuple[int, int], int] = {}
        for rid, d in rows:
            last_in_week[d.isocalendar()[:2]] = rid
        keep.update(last_in_week.values())
        drop = [rid for rid, _ in rows if rid not in keep]
        for i in range(0, len(drop), 900):
            db.execute(delete(StockPrice).where(StockPrice.id.in_(drop[i : i + 900])))
        deleted += len(drop)
    db.commit()
    return deleted
