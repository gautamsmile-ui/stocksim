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
as an action. The ex-day *open* is tried too: on the ex-date a stock can also
rally or fall sharply (Bosch, 23 Dec 2026: 1:20, opened +3% but closed +19%),
while its open is usually still close to the adjusted previous close.
A real 50% one-day crash is rare and almost never lands within a
few percent of an exact factor; a whole market falling together (2008, March
2020) is cancelled out by the market adjustment, and dates where many stocks
"jump" at once are ignored altogether.

Where Yahoo Finance knows the stock's splits and bonus issues, those win
(:func:`refresh_known_splits` looks up stocks that have a suspicious jump, and
the answers are kept in ``data_cache/nse_splits.json``): its ratio is exact,
which matters for old history kept as weekly rows, where a 5:1 bonus (1/6) and
a 1:5 split (1/5) can look alike.

Every price before the ex-date is multiplied by the ratio (and volume divided
by it). Ordinary dividends are not adjusted, as on most charting sites.
Demergers are not standard factors and are not detected.
"""
from __future__ import annotations

import json
import logging
import math
import time
import statistics
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from fractions import Fraction
from pathlib import Path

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
# For large factors (1/4 and beyond, or 4x) a missed action is ln(4) away from "no action", so the
# persistence check can tolerate the stock moving a lot around the ex-date.
BIG_FACTOR_PERSIST_TOL = 0.40
# Real corporate actions hit a handful of stocks on a given day. When many stocks
# "jump" together the cause is market-wide (a missed session, a crash), not an action.
MARKETWIDE_MIN = 10
MARKETWIDE_SHARE = 0.01
MARKET_MIN_STOCKS = 20


SPLITS_FILE = "nse_splits.json"
SUSPECT_LOW, SUSPECT_HIGH = 0.7, 1.6  # raw close ratios worth asking Yahoo about
ALIGN_DAYS = 8  # Yahoo's date vs our row (weekly rows in old history) may differ by this much
ALIGN_TOL = 0.5  # |ln(observed / ratio)| for our own prices to confirm Yahoo's split

KnownSplits = dict[int, list[tuple[date, Decimal]]]


def _splits_path(cache_dir: Path | None) -> Path:
    if cache_dir is None:
        from app.config import get_settings

        cache_dir = get_settings().data_cache_dir
    return Path(cache_dir) / SPLITS_FILE


def load_known_splits(cache_dir: Path | None = None) -> KnownSplits:
    """Stock id -> Yahoo's splits, for every stock looked up so far (an empty list = none)."""
    path = _splits_path(cache_dir)
    try:
        raw = json.loads(path.read_text())
    except (OSError, ValueError):
        return {}
    out: KnownSplits = {}
    for sid, entry in raw.items():
        try:
            out[int(sid)] = [(date.fromisoformat(d), Decimal(r)) for d, r in entry.get("splits", [])]
        except (TypeError, ValueError, ArithmeticError):
            continue
    return out


def refresh_known_splits(
    db: Session, provider, cache_dir: Path | None = None, budget_seconds: float = 300, today: date | None = None
) -> int:
    """Ask Yahoo for the splits of NSE stocks whose raw prices jump by 30%+ in a day.

    A stock is asked again only when a new jump appears after its last check, so after the
    first runs this is a handful of requests a day. Returns the number of stocks looked up.
    """
    from app.ingestion.yahoo import yahoo_symbol

    path = _splits_path(cache_dir)
    try:
        raw: dict = json.loads(path.read_text())
    except (OSError, ValueError):
        raw = {}
    today = today or datetime.now(timezone.utc).date()
    latest_jump: dict[int, date] = {}
    prev: dict[int, float] = {}
    q = (
        select(StockPrice.stock_id, StockPrice.trade_date, StockPrice.close)
        .join(Stock, Stock.id == StockPrice.stock_id)
        .where(Stock.exchange == Exchange.NSE, StockPrice.source != "demo")
        .order_by(StockPrice.stock_id, StockPrice.trade_date)
    )
    for sid, d, c in db.execute(q):
        c = float(c)
        a = prev.get(sid)
        if a and c > 0 and not SUSPECT_LOW < c / a < SUSPECT_HIGH:
            latest_jump[sid] = d
        prev[sid] = c
    todo = []
    for sid, d in latest_jump.items():
        checked = (raw.get(str(sid)) or {}).get("checked")
        if checked is None or date.fromisoformat(checked) < d:
            todo.append((d, sid))
    todo.sort(reverse=True)  # newest jumps first
    stocks = {s.id: s for s in db.execute(select(Stock).where(Stock.id.in_([sid for _, sid in todo]))).scalars()} if todo else {}
    t0, looked, failures = time.monotonic(), 0, 0
    for _, sid in todo:
        if time.monotonic() - t0 > budget_seconds or failures > 20:
            break
        stock = stocks.get(sid)
        if stock is None:
            continue
        try:
            chart = provider.splits(yahoo_symbol(stock))
        except Exception as exc:  # unknown symbol, network trouble...
            failures += 1
            log.info("Yahoo splits for %s failed: %s", stock.symbol, exc)
            continue
        failures = 0
        raw[str(sid)] = {
            "symbol": stock.symbol,
            "checked": today.isoformat(),
            "splits": [[sp.ex_date.isoformat(), str(sp.ratio)] for sp in chart],
        }
        looked += 1
    if looked:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_text(json.dumps(raw, indent=0, sort_keys=True))
    log.info("Yahoo splits: looked up %d of %d stocks with unexplained jumps", looked, len(todo))
    return looked


def align_known(rows: Sequence[tuple], splits: Sequence[tuple[date, Decimal]]) -> list[tuple[date, Decimal]]:
    """Place Yahoo's splits on our own rows: the row near Yahoo's date whose jump matches."""
    out = []
    for ex, ratio in splits:
        best, best_err = None, ALIGN_TOL
        for i in range(1, len(rows)):
            d = rows[i][0]
            if abs((d - ex).days) > ALIGN_DAYS:
                continue
            a, b = rows[i - 1][1], rows[i][1]
            if a <= 0 or b <= 0:
                continue
            err = abs(math.log(b / a / float(ratio)))
            if err < best_err:
                best, best_err = d, err
        if best is not None:
            out.append((best, ratio.quantize(RATIO_Q, ROUND_HALF_UP)))
    return out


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


def _is_big(f: Fraction) -> bool:
    return f <= Fraction(1, 4) or f >= 4


def find_actions(series: dict[int, Sequence[tuple]]) -> list[tuple[int, date, Decimal]]:
    """Detect (stock_id, ex_date, ratio) from per-stock series sorted by date.

    Rows are (date, close) or (date, close, open); open may be None or 0 when unknown.
    """
    moves: dict[date, list[float]] = {}
    for rows in series.values():
        for prev, cur in zip(rows, rows[1:]):
            a, d, b = prev[1], cur[0], cur[1]
            if a > 0 and b > 0:
                moves.setdefault(d, []).append(b / a)
    market = {d: statistics.median(v) for d, v in moves.items() if len(v) >= MARKET_MIN_STOCKS}

    by_day: dict[date, list[tuple[int, Decimal]]] = {}
    for sid, rows in series.items():
        closes = [r[1] for r in rows]
        for i in range(1, len(rows)):
            d0, a = rows[i - 1][0], rows[i - 1][1]
            d, b = rows[i][0], rows[i][1]
            o = rows[i][2] if len(rows[i]) > 2 else None
            if a <= 0 or b <= 0:
                continue
            gap = (d - d0).days
            mkt = market.get(d, 1.0)
            f = match_factor(b / a / mkt, gap)
            if f is None and o and o > 0:
                f = match_factor(o / a / mkt, gap)
            if f is None:
                continue
            pre = _median(closes[max(0, i - PERSIST) : i])
            post = _median(closes[i : i + PERSIST])
            tol = (DAILY_TOL if gap <= 5 else WEEKLY_TOL) + 0.10
            if _is_big(f):
                tol = max(tol, BIG_FACTOR_PERSIST_TOL)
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


def recompute_actions(
    db: Session, exchange: Exchange = Exchange.NSE, known: KnownSplits | None = None
) -> tuple[int, int]:
    """Re-detect all actions for an exchange from stored prices; returns (added, removed).

    ``known`` (default: the saved Yahoo lookups) gives exact splits for some stocks; they
    replace whatever the price-gap heuristic found within a few days of them.
    New actions also rescale open positions held across the ex-date.
    """
    if known is None:
        known = load_known_splits() if exchange == Exchange.NSE else {}
    series: dict[int, list[tuple[date, float, float | None]]] = {}
    q = (
        select(StockPrice.stock_id, StockPrice.trade_date, StockPrice.close, StockPrice.open)
        .join(Stock, Stock.id == StockPrice.stock_id)
        .where(Stock.exchange == exchange, StockPrice.source != "demo")
        .order_by(StockPrice.stock_id, StockPrice.trade_date)
    )
    for sid, d, c, o in db.execute(q):
        series.setdefault(sid, []).append((d, float(c), float(o) if o is not None else None))
    found = {(sid, d): r for sid, d, r in find_actions(series)}
    for sid, splits in known.items():
        rows = series.get(sid)
        if not rows or not splits:
            continue
        exact = align_known(rows, splits)
        for ex, _ in exact:
            for key in [k for k in found if k[0] == sid and abs((k[1] - ex).days) <= ALIGN_DAYS]:
                del found[key]
        for ex, r in exact:
            found[(sid, ex)] = r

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
