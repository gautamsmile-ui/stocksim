"""Corporate actions: detection from price history and history adjustment.

Splits, bonus issues and consolidations make the raw price jump overnight
without anyone gaining or losing money (a 1:1 bonus halves the price, a 1:10
split divides it by ten). Charted naively, the "all time" view then shows
crashes that never happened.

NSE's bhavcopy does *not* adjust its "previous close" for these events, and its
corporate-action feeds are not reachable from CI, so actions are inferred from
the stored closes: a gap between two consecutive rows whose size is very close
to a standard split/bonus factor (1/2, 1/5, 1/10, 2/3...) after removing that
day's market-wide move, and which persists over the following rows, is treated
as an action. A real 50% one-day crash is rare and almost never lands within a
few percent of an exact factor; a whole market falling together (2008, March
2020) is cancelled out by the market adjustment, and dates where many stocks
"jump" at once are ignored altogether.

Every price before the ex-date is multiplied by the ratio (and volume divided
by it). Ordinary dividends are not adjusted, as on most charting sites.
Demergers are not standard factors and are not detected.
"""
from __future__ import annotations

import logging
import math
import statistics
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models import CorporateAction, Exchange, Holding, MarketDay, Portfolio, Stock, StockPrice

log = logging.getLogger(__name__)

RATIO_Q = Decimal("0.0000000001")
QTY_Q = Decimal("0.00000001")
# Price factors of common Indian corporate actions:
#   bonus a:b -> b/(a+b)   (1:1 -> 1/2, 1:2 -> 2/3, 2:3 -> 3/5, 4:1 -> 1/5)
#   split     -> new FV / old FV (10 -> 2: 1/5, 10 -> 1: 1/10, 5 -> 2: 2/5)
#   both      -> product (Bajaj Finance 2025: 1:2 split + 4:1 bonus = 1/10)
DOWN_FACTORS = tuple(
    Fraction(*f)
    for f in [(1, 2), (2, 3), (3, 5), (1, 3), (2, 5), (1, 4), (1, 5), (1, 6), (1, 8), (1, 10), (1, 20), (1, 25), (1, 50), (1, 100)]
)
UP_FACTORS = tuple(Fraction(n) for n in (2, 3, 4, 5, 10))  # consolidations (reverse splits)
MAX_DOWN = 0.70  # smaller drops than -30% are left alone: real moves of that size are common
MIN_UP = 1.9
DAILY_TOL = 0.06  # |ln(observed / factor)| for consecutive trading days (ex-day moves are small)
WEEKLY_TOL = 0.12  # rows a week apart (thinned old history) move more
CLOSE_FACTORS = {Fraction(2, 3), Fraction(3, 5)}  # near each other and near ordinary crashes: stricter
PERSIST = 5  # rows on each side whose medians must confirm the jump
# Real corporate actions hit a handful of stocks on a given day. When many stocks
# "jump" together the cause is market-wide (a missed session, a crash), not an action.
MARKETWIDE_MIN = 10
MARKETWIDE_SHARE = 0.01
MARKET_MIN_STOCKS = 20


def is_marketwide(candidates: int, compared: int) -> bool:
    return candidates > max(MARKETWIDE_MIN, int(compared * MARKETWIDE_SHARE))


def _median(xs: Sequence[float]) -> float:
    s = sorted(xs)
    return s[len(s) // 2]


def match_factor(observed: float, gap_days: int) -> Fraction | None:
    """The standard factor an observed close ratio corresponds to, if any."""
    if observed <= 0 or MAX_DOWN < observed < MIN_UP:
        return None
    f = min(DOWN_FACTORS if observed < 1 else UP_FACTORS, key=lambda f: abs(math.log(observed / f)))
    tol = DAILY_TOL if gap_days <= 5 else WEEKLY_TOL
    if f in CLOSE_FACTORS:
        tol /= 2
    return f if abs(math.log(observed / f)) <= tol else None


def find_actions(series: dict[int, Sequence[tuple[date, float]]]) -> list[tuple[int, date, Decimal]]:
    """Detect (stock_id, ex_date, ratio) from per-stock (date, close) series sorted by date."""
    moves: dict[date, list[float]] = {}
    for rows in series.values():
        for (_, a), (d, b) in zip(rows, rows[1:]):
            if a > 0 and b > 0:
                moves.setdefault(d, []).append(b / a)
    market = {d: statistics.median(v) for d, v in moves.items() if len(v) >= MARKET_MIN_STOCKS}

    by_day: dict[date, list[tuple[int, Decimal]]] = {}
    for sid, rows in series.items():
        closes = [c for _, c in rows]
        for i in range(1, len(rows)):
            (d0, a), (d, b) = rows[i - 1], rows[i]
            if a <= 0 or b <= 0:
                continue
            f = match_factor(b / a / market.get(d, 1.0), (d - d0).days)
            if f is None:
                continue
            pre = _median(closes[max(0, i - PERSIST) : i])
            post = _median(closes[i : i + PERSIST])
            tol = (DAILY_TOL if (d - d0).days <= 5 else WEEKLY_TOL) + 0.10
            if pre <= 0 or post <= 0 or abs(math.log(post / pre / f)) > tol:
                continue  # a one-day glitch, or the price did not stay at the new level
            ratio = (Decimal(f.numerator) / Decimal(f.denominator)).quantize(RATIO_Q, ROUND_HALF_UP)
            by_day.setdefault(d, []).append((sid, ratio))

    out: list[tuple[int, date, Decimal]] = []
    for d, found in sorted(by_day.items()):
        if is_marketwide(len(found), len(moves.get(d, []))):
            log.warning("ignoring %d simultaneous price jumps on %s", len(found), d)
            continue
        out.extend((sid, d, r) for sid, r in found)
    return out


def recompute_actions(db: Session, exchange: Exchange = Exchange.NSE) -> tuple[int, int]:
    """Re-detect all actions for an exchange from stored prices; returns (added, removed).

    New actions also rescale open positions held across the ex-date.
    """
    series: dict[int, list[tuple[date, float]]] = {}
    q = (
        select(StockPrice.stock_id, StockPrice.trade_date, StockPrice.close)
        .join(Stock, Stock.id == StockPrice.stock_id)
        .where(Stock.exchange == exchange, StockPrice.source != "demo")
        .order_by(StockPrice.stock_id, StockPrice.trade_date)
    )
    for sid, d, c in db.execute(q):
        series.setdefault(sid, []).append((d, float(c)))
    found = {(sid, d): r for sid, d, r in find_actions(series)}

    existing = {
        (sid, d): (aid, r)
        for aid, sid, d, r in db.execute(
            select(CorporateAction.id, CorporateAction.stock_id, CorporateAction.ex_date, CorporateAction.ratio)
            .join(Stock, Stock.id == CorporateAction.stock_id)
            .where(Stock.exchange == exchange)
        )
    }
    stale = [aid for key, (aid, r) in existing.items() if found.get(key) != r]
    for i in range(0, len(stale), 900):
        db.execute(delete(CorporateAction).where(CorporateAction.id.in_(stale[i : i + 900])))
    db.flush()
    added = 0
    for (sid, d), r in sorted(found.items(), key=lambda kv: kv[0][1]):
        if existing.get((sid, d), (None, None))[1] == r:
            continue
        record_action(db, sid, d, r)
        added += 1
    db.commit()
    if added or stale:
        log.info("corporate actions for %s: %d added, %d removed", exchange.value, added, len(stale))
    return added, len(stale)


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
