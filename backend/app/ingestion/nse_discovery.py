"""Grow the Indian stock universe automatically from the NSE bhavcopy.

Every NSE equity in the EQ series whose latest close is at or above
``min_price`` (default ₹100) and that actually traded is added to ``stocks``.
ETFs and index/liquid funds are skipped. Existing stocks are never removed or
renamed, so the universe only grows; a stock that later falls below the
threshold simply stays.

New listings (IPOs) are added whatever their price: every symbol NSE has listed
is remembered in ``seen_path``, and a symbol that appears for the first time in
the EQ or BE series is a new listing. (SME listings, series SM/ST, are left out.)
The first run only records the symbols it sees.
"""
from __future__ import annotations

import json
import logging
import re
from collections import Counter
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.ingestion.nse import NSEBhavcopyProvider, parse_bhavcopy
from app.models import Exchange, Stock

log = logging.getLogger(__name__)

NON_STOCK_TYPES = {"ETF", "MF", "IDX", "BND", "DEB", "GS", "TB", "INVIT", "REIT"}


def is_fund(name: str | None) -> bool:
    """True for ETFs / index / liquid funds, which NSE lists in the EQ series as "<FUND HOUSE> - <SCHEME>".

    Real companies keep a Ltd/Limited suffix ("HDFC AMC LIMITED") and do not use a spaced dash.
    """
    if not name:
        return False
    n = name.upper()
    if re.search(r"[A-Z]AMC\b", n):  # NIPPONAMC, UTIAMC, EDELAMC-...
        return True
    if re.search(r"\s-\s", n) and not re.search(r"\b(LTD|LIMITED|L)\.?$", n):
        return True
    return bool(re.search(r"\bETF\b|\bBEES\b|\bFUND\b|\bINDEX\b|\bLIQUID\b", n))

# Words that are title-cased even when short; other words of <=4 letters are
# treated as acronyms (HDFC, ITC, NMDC) and kept upper-case.
COMMON_WORDS = {
    "AND", "OF", "THE", "LTD", "CO", "CORP", "INC", "BANK", "INDIA", "LIFE", "GAS", "OIL", "TEA", "AUTO",
    "FOOD", "GOLD", "HOME", "CARE", "TECH", "PIPE", "PIPES", "WIRE", "MILL", "MILLS", "SUGAR", "PAPER",
    "FIN", "FINANCE", "CITY", "STAR", "SUN", "NEW", "GLOBAL", "ROAD", "PORT", "PORTS", "SOFT", "DATA",
    "LABS", "LAB", "PARK", "BEAR", "GEAR", "GEARS", "TYRE", "TYRES", "HUB", "WAY", "WORK", "WORKS", "FARM",
    "ZINC", "IRON", "STEEL", "AGRO", "BIO", "FIRE", "AIR", "SEA", "SHIP", "BOOK", "BOOKS", "CARS", "CAR",
    "BEST", "FIRST", "GOOD", "PURE", "TRUE", "BLUE", "RED", "GREEN", "WHITE", "BLACK", "GRID", "LAND",
    "BIG", "ONE", "TWO", "TATA", "SERV", "SONS", "RAIL", "MINE", "GLASS", "FILM", "MEDIA", "OPEN", "SAFE", "WIND", "SOLAR",
}


CONNECTORS = {"OF", "AND", "THE", "FOR", "IN"}


def pretty_name(raw: str | None, fallback: str) -> str:
    if not raw:
        return fallback
    words = []
    for i, w in enumerate(raw.strip().split()):
        core = re.sub(r"[^A-Za-z]", "", w)
        if i > 0 and core.upper() in CONNECTORS:
            words.append(w.lower())
        elif core.upper() in COMMON_WORDS or len(core) > 4:
            words.append(w.capitalize() if w.isalpha() else w.title())
        else:
            words.append(w.upper())
    name = " ".join(words)
    return re.sub(r"\bLtd\b\.?", "Ltd", name)


@dataclass
class DiscoveryResult:
    file_date: date | None = None
    eq_rows: int = 0
    eligible: int = 0
    added: list[str] = field(default_factory=list)
    instrument_types: dict[str, int] = field(default_factory=dict)
    skipped_funds: int = 0
    deactivated: list[str] = field(default_factory=list)
    new_listings: list[str] = field(default_factory=list)


def discover_nse_stocks(
    db: Session, provider: NSEBhavcopyProvider, min_price: Decimal, as_of: date | None = None, lookback_days: int = 10,
    seen_path: Path | None = None,
) -> DiscoveryResult:
    result = DiscoveryResult()
    as_of = as_of or date.today()
    rows = None
    for i in range(lookback_days):
        d = as_of - timedelta(days=i)
        if d.weekday() >= 5:
            continue
        try:
            content = provider._download(d)
        except Exception as exc:  # unreachable source: nothing to discover this run
            log.warning("NSE discovery: download for %s failed: %s", d, exc)
            continue
        if content:
            rows = parse_bhavcopy(content, d)
            result.file_date = d
            break
    if rows is None:
        log.warning("NSE discovery: no bhavcopy found in the last %d days", lookback_days)
        return result

    existing = {s for (s,) in db.execute(select(Stock.symbol).where(Stock.exchange == Exchange.NSE))}
    existing_isin = {i for (i,) in db.execute(select(Stock.isin).where(Stock.exchange == Exchange.NSE, Stock.isin.is_not(None)))}
    seen: set[str] | None = None
    if seen_path and seen_path.exists():
        try:
            seen = set(json.loads(seen_path.read_text()).get("symbols", []))
        except (ValueError, OSError):
            seen = None
    types: Counter[str] = Counter()
    for r in rows.values():
        new_listing = seen is not None and r["symbol"] not in seen and r["series"] in ("EQ", "BE")
        if r["series"] != "EQ" and not new_listing:
            continue
        if r["series"] == "EQ":
            result.eq_rows += 1
            types[r["instrument_type"] or "?"] += 1
        if (r["instrument_type"] or "").upper() in NON_STOCK_TYPES or is_fund(r["name"]):
            result.skipped_funds += 1
            continue
        if r["volume"] <= 0 or (r["close"] < min_price and not new_listing):
            continue
        result.eligible += 1
        if r["symbol"] in existing or (r["isin"] and r["isin"] in existing_isin):
            continue
        if new_listing:
            result.new_listings.append(r["symbol"])
        db.add(
            Stock(
                symbol=r["symbol"],
                exchange=Exchange.NSE,
                company_name=pretty_name(r["name"], r["symbol"])[:255],
                currency="INR",
                sector=None,
                isin=r["isin"],
                is_active=True,
            )
        )
        result.added.append(r["symbol"])
    # Funds added before the filter existed: auto-discovered rows have no sector.
    for stock in db.execute(
        select(Stock).where(Stock.exchange == Exchange.NSE, Stock.sector.is_(None), Stock.is_active.is_(True))
    ).scalars():
        if is_fund(stock.company_name):
            stock.is_active = False
            result.deactivated.append(stock.symbol)
    db.commit()
    if seen_path:
        seen_path.parent.mkdir(parents=True, exist_ok=True)
        seen_path.write_text(json.dumps({"as_of": result.file_date.isoformat(), "symbols": sorted((seen or set()) | set(rows))}))
    result.instrument_types = dict(types)
    log.info(
        "NSE discovery from %s: %d EQ rows, %d eligible (>= %s), %d new (new listings: %s), %d funds skipped",
        result.file_date, result.eq_rows, result.eligible, min_price, len(result.added), result.new_listings or "none",
        result.skipped_funds,
    )
    return result
