"""Corporate actions: detection from exchange data and history adjustment.

Splits, bonus issues, demergers and rights issues make the raw price fall
overnight without anyone losing money (HUL's ice-cream demerger, a 1:5 split...).
Charted naively, the "all time" view then shows a crash that never happened.

NSE's bhavcopy reports, for every stock and day, the *previous close adjusted
for any corporate action effective that day*. So for two consecutive trading
days of a stock

    ratio = prev_close(today, as reported) / close(yesterday, as traded)

is 1.0 on a normal day and e.g. 0.2 on a 1:5 split. Every price before the
ex-date is multiplied by the ratio (and volume divided by it) to get a history
that is comparable with today's price. Ordinary dividends are not adjusted by
NSE and are ignored here, as most charting sites do.
"""
from __future__ import annotations

import logging
from collections.abc import Iterable, Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import CorporateAction, Holding, MarketDay, Portfolio, StockPrice

log = logging.getLogger(__name__)

THRESHOLD = Decimal("0.005")  # ignore |ratio - 1| <= 0.5% (rounding, tiny rights issues)
RATIO_Q = Decimal("0.0000000001")
QTY_Q = Decimal("0.00000001")
LOOKBACK_DAYS = 60


def action_ratio(prev_close_reported: Decimal | None, last_close: Decimal | None) -> Decimal | None:
    """Ratio for a corporate action, or None if the two closes agree."""
    if not prev_close_reported or not last_close or prev_close_reported <= 0 or last_close <= 0:
        return None
    r = prev_close_reported / last_close
    if abs(r - 1) <= THRESHOLD or not (Decimal("0.01") <= r <= 100):
        return None  # no action, or an implausible value from a data glitch
    return r.quantize(RATIO_Q, ROUND_HALF_UP)


def _insert_for(session: Session):
    from app.ingestion.service import _insert_for as f

    return f(session)


def record_market_days(db: Session, exchange: str, days: dict[date, str]) -> None:
    if not days:
        return
    insert = _insert_for(db)
    rows = [{"exchange": exchange, "day": d, "status": s} for d, s in days.items()]
    for i in range(0, len(rows), 500):
        stmt = insert(MarketDay).values(rows[i : i + 500])
        stmt = stmt.on_conflict_do_update(index_elements=["exchange", "day"], set_={"status": stmt.excluded.status})
        db.execute(stmt)


def record_action(db: Session, stock_id: int, ex_date: date, ratio: Decimal) -> bool:
    """Store an action; returns True if it is new. Also rescales open positions."""
    existing = db.execute(
        select(CorporateAction).where(CorporateAction.stock_id == stock_id, CorporateAction.ex_date == ex_date)
    ).scalar_one_or_none()
    if existing is not None:
        return False
    db.add(CorporateAction(stock_id=stock_id, ex_date=ex_date, ratio=ratio))
    db.flush()
    adjust_holdings(db, stock_id, ex_date, ratio)
    log.info("corporate action: stock %s ex %s ratio %s", stock_id, ex_date, ratio)
    return True


def adjust_holdings(db: Session, stock_id: int, ex_date: date, ratio: Decimal) -> int:
    """Rescale positions held across ``ex_date`` so their value is unchanged.

    A 1:5 split (ratio 0.2) turns 10 shares at avg 500 into 50 shares at avg 100.
    For a demerger the position simply grows to compensate for the value that
    moved to the new company, keeping the simulation fair.
    """
    holdings = db.execute(
        select(Holding)
        .join(Portfolio, Portfolio.id == Holding.portfolio_id)
        .where(Holding.stock_id == stock_id, Holding.quantity > 0, Portfolio.is_active.is_(True))
    ).scalars()
    n = 0
    for h in holdings:
        through = h.adjusted_through or (h.created_at.date() if h.created_at else None)
        if through is not None and through >= ex_date:
            continue
        h.quantity = (h.quantity / ratio).quantize(QTY_Q, ROUND_HALF_UP)
        h.average_cost_points = (h.average_cost_points * ratio).quantize(QTY_Q, ROUND_HALF_UP)
        h.adjusted_through = ex_date
        h.updated_at = datetime.now(timezone.utc)
        n += 1
    return n


def _covered(days: set[date], a: date, b: date) -> bool:
    """True if every weekday strictly between a and b was checked (traded or holiday)."""
    d = a + timedelta(days=1)
    while d < b:
        if d.weekday() < 5 and d not in days:
            return False
        d += timedelta(days=1)
    return True


def detect_recent(db: Session, stock_ids: Iterable[int], since: date, exchange: str = "NSE") -> int:
    """Find actions with ex-date >= ``since`` from consecutive stored rows."""
    ids = list(stock_ids)
    if not ids:
        return 0
    lo = since - timedelta(days=LOOKBACK_DAYS)
    checked = {
        d for (d,) in db.execute(select(MarketDay.day).where(MarketDay.exchange == exchange, MarketDay.day >= lo))
    }
    found = 0
    for i in range(0, len(ids), 500):
        chunk = ids[i : i + 500]
        rows = db.execute(
            select(StockPrice.stock_id, StockPrice.trade_date, StockPrice.close, StockPrice.prev_close)
            .where(StockPrice.stock_id.in_(chunk), StockPrice.trade_date >= lo)
            .order_by(StockPrice.stock_id, StockPrice.trade_date)
        ).all()
        prev = None
        for sid, d, close, prev_close in rows:
            if prev is not None and prev[0] == sid and d >= since and _covered(checked, prev[1], d):
                r = action_ratio(prev_close, prev[2])
                if r is not None and record_action(db, sid, d, r):
                    found += 1
            prev = (sid, d, close)
    return found


@dataclass
class Bar:
    d: date
    o: Decimal
    h: Decimal
    l: Decimal
    c: Decimal
    v: int


def adjust_bars(bars: Sequence, actions: Sequence[tuple[date, Decimal]]) -> list[Bar]:
    """Back-adjust OHLCV for corporate actions. ``bars`` must be sorted by date.

    Accepts StockPrice rows or anything with trade_date/open/high/low/close/volume.
    """
    acts = sorted(actions, key=lambda a: a[0])
    out: list[Bar] = []
    # factor for a bar = product of ratios of all actions with ex_date > bar date
    factor = Decimal(1)
    for _, r in acts:
        factor *= Decimal(r)
    j = 0
    q = Decimal("0.0001")
    for b in bars:
        while j < len(acts) and acts[j][0] <= b.trade_date:
            factor /= Decimal(acts[j][1])
            j += 1
        if factor == 1:
            out.append(Bar(b.trade_date, b.open, b.high, b.low, b.close, b.volume))
        else:
            out.append(
                Bar(
                    b.trade_date,
                    (b.open * factor).quantize(q, ROUND_HALF_UP),
                    (b.high * factor).quantize(q, ROUND_HALF_UP),
                    (b.low * factor).quantize(q, ROUND_HALF_UP),
                    (b.close * factor).quantize(q, ROUND_HALF_UP),
                    int(b.volume / factor) if factor else b.volume,
                )
            )
    return out


def actions_for(db: Session, stock_id: int) -> list[tuple[date, Decimal]]:
    return [
        (d, r)
        for d, r in db.execute(
            select(CorporateAction.ex_date, CorporateAction.ratio)
            .where(CorporateAction.stock_id == stock_id)
            .order_by(CorporateAction.ex_date)
        )
    ]


def actions_by_stock(db: Session) -> dict[int, list[tuple[date, Decimal]]]:
    out: dict[int, list[tuple[date, Decimal]]] = {}
    for sid, d, r in db.execute(
        select(CorporateAction.stock_id, CorporateAction.ex_date, CorporateAction.ratio).order_by(CorporateAction.ex_date)
    ):
        out.setdefault(sid, []).append((d, r))
    return out
