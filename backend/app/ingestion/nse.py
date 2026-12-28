"""NSE end-of-day data from the official CM bhavcopy archive.

NSE publishes one bhavcopy file per trading day containing OHLCV for every
listed instrument. One download therefore covers the whole Indian universe,
which keeps the pipeline fast and polite.

* Since 8 Jul 2024 (UDiFF format):
  https://nsearchives.nseindia.com/content/cm/BhavCopy_NSE_CM_0_0_0_YYYYMMDD_F_0000.csv.zip
  columns: TradDt, TckrSymb, SctySrs, ISIN, OpnPric, HghPric, LwPric, ClsPric, PrvsClsgPric, TtlTradgVol, ...
* Before that (legacy format):
  https://nsearchives.nseindia.com/content/historical/EQUITIES/YYYY/MON/cmDDMONYYYYbhav.csv.zip
  columns: SYMBOL, SERIES, OPEN, HIGH, LOW, CLOSE, PREVCLOSE, TOTTRDQTY, TIMESTAMP, ISIN

The previous close NSE reports is already adjusted for corporate actions taking
effect that day (splits, bonuses, demergers), which is how they are detected.

No file is published for weekends and exchange holidays; a 404 is therefore
treated as "no trading on that date", not as an error.
"""
from __future__ import annotations

import csv
import io
import logging
import zipfile
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from app.ingestion.base import DailyBar, FetchResult
from app.ingestion.http import CachedHttpClient, NotFound
from app.models import Stock

log = logging.getLogger(__name__)

UDIFF_START = date(2024, 7, 8)
PREFERRED_SERIES = ("EQ", "BE", "BZ", "SM")
MAX_CONSECUTIVE_FAILURES = 5  # give up early when the archive is unreachable

BROWSER_HEADERS = {
    "User-Agent": (
        "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 "
        "(KHTML, like Gecko) Chrome/124.0 Safari/537.36"
    ),
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
    "Referer": "https://www.nseindia.com/",
}


def bhavcopy_url(base: str, d: date) -> str:
    if d >= UDIFF_START:
        return f"{base}/content/cm/BhavCopy_NSE_CM_0_0_0_{d:%Y%m%d}_F_0000.csv.zip"
    mon = d.strftime("%b").upper()
    return f"{base}/content/historical/EQUITIES/{d:%Y}/{mon}/cm{d:%d}{mon}{d:%Y}bhav.csv.zip"


def _dec(v: str | None) -> Decimal | None:
    if v is None:
        return None
    v = v.strip().replace(",", "")
    if not v or v == "-":
        return None
    try:
        return Decimal(v)
    except InvalidOperation:
        return None


def parse_bhavcopy(content: bytes, expected_date: date) -> dict[str, dict]:
    """Parse a (zipped or plain) bhavcopy into {symbol: row} for equity series.

    Each row is a dict: symbol, series, isin, open, high, low, close, prev_close, last, volume,
    trade_date, name, instrument_type.
    When a symbol appears in several series, the first of PREFERRED_SERIES wins.
    """
    if content[:2] == b"PK":
        with zipfile.ZipFile(io.BytesIO(content)) as zf:
            name = next(n for n in zf.namelist() if n.lower().endswith(".csv"))
            text = zf.read(name).decode("utf-8-sig", errors="replace")
    else:
        text = content.decode("utf-8-sig", errors="replace")

    reader = csv.DictReader(io.StringIO(text))
    reader.fieldnames = [f.strip() for f in (reader.fieldnames or [])]
    udiff = "TckrSymb" in reader.fieldnames

    out: dict[str, dict] = {}
    for raw in reader:
        r = {k.strip(): (v or "").strip() for k, v in raw.items() if k}
        if udiff:
            symbol, series, isin = r.get("TckrSymb"), r.get("SctySrs"), r.get("ISIN")
            name, itype = r.get("FinInstrmNm") or None, r.get("FinInstrmTp") or None
            o, h, l, c = (_dec(r.get(k)) for k in ("OpnPric", "HghPric", "LwPric", "ClsPric"))
            pc = _dec(r.get("PrvsClsgPric"))
            last = _dec(r.get("LastPric"))
            vol = _dec(r.get("TtlTradgVol"))
            dstr = r.get("TradDt")
            try:
                td = datetime.strptime(dstr, "%Y-%m-%d").date() if dstr else expected_date
            except ValueError:
                td = expected_date
        else:
            symbol, series, isin = r.get("SYMBOL"), r.get("SERIES"), r.get("ISIN")
            name, itype = None, None
            o, h, l, c = (_dec(r.get(k)) for k in ("OPEN", "HIGH", "LOW", "CLOSE"))
            pc = _dec(r.get("PREVCLOSE"))
            last = _dec(r.get("LAST"))
            vol = _dec(r.get("TOTTRDQTY"))
            dstr = r.get("TIMESTAMP")
            try:
                td = datetime.strptime(dstr, "%d-%b-%Y").date() if dstr else expected_date
            except ValueError:
                td = expected_date
        if not symbol or series not in PREFERRED_SERIES or None in (o, h, l, c):
            continue
        row = {
            "symbol": symbol,
            "series": series,
            "isin": isin or None,
            "open": o,
            "high": h,
            "low": l,
            "close": c,
            "prev_close": pc if pc and pc > 0 else None,
            # Price of the very last trade. NSE's official close (ClsPric) is instead a
            # weighted average of the last 30 minutes, so the two can differ.
            "last": last if last and last > 0 else None,
            "volume": int(vol or 0),
            "trade_date": td,
            "name": name,
            "instrument_type": itype,
        }
        existing = out.get(symbol)
        if existing is None or PREFERRED_SERIES.index(series) < PREFERRED_SERIES.index(existing["series"]):
            out[symbol] = row
    return out


def trading_day_candidates(start: date, end: date) -> list[date]:
    """Every day between start and end inclusive; a missing file means no trading.

    Weekends are included because NSE occasionally trades on them (Budget day,
    Diwali Muhurat trading, disaster-recovery drills). Skipping such a session
    would make the next day's reported previous close look like a market-wide
    corporate action.
    """
    days, d = [], start
    while d <= end:
        days.append(d)
        d += timedelta(days=1)
    return days


class NSEBhavcopyProvider:
    name = "nse_bhavcopy"

    def __init__(self, client: CachedHttpClient, base_url: str, today: date | None = None) -> None:
        self.client = client
        self.base_url = base_url.rstrip("/")
        self.today = today

    def _download(self, d: date) -> bytes | None:
        url = bhavcopy_url(self.base_url, d)
        # Past bhavcopies are immutable -> cache them. Today's file may not be final yet.
        today = self.today or date.today()
        cache_key = url if d < today else None
        try:
            content, _ = self.client.get_bytes(url, cache_key=cache_key, suffix=".zip")
            return content
        except NotFound:
            return None

    def fetch(self, stocks: list[Stock], start: date, end: date) -> FetchResult:
        result = FetchResult()
        seen: set[int] = set()
        files_ok = 0
        download_errors: list[str] = []

        consecutive_failures = 0
        for d in trading_day_candidates(start, end):
            if consecutive_failures >= MAX_CONSECUTIVE_FAILURES:
                download_errors.append(f"stopped after {consecutive_failures} consecutive download failures (source unreachable?)")
                break
            try:
                content = self._download(d)
                consecutive_failures = 0
            except Exception as exc:  # network / HTTP failure for this date
                consecutive_failures += 1
                download_errors.append(f"{d}: {exc}")
                log.error("NSE bhavcopy %s failed: %s", d, exc)
                continue
            if content is None:
                result.notes.append(f"{d}: no bhavcopy published (market holiday or not yet available)")
                today = self.today or date.today()
                if d < today:  # today's file may simply not be out yet
                    result.market_days[d] = "holiday"
                continue
            try:
                rows = parse_bhavcopy(content, d)
            except Exception as exc:
                download_errors.append(f"{d}: unparseable bhavcopy ({exc})")
                continue
            files_ok += 1
            result.market_days[d] = "ok"
            isin_index = {r["isin"]: r for r in rows.values() if r["isin"]}
            for stock in stocks:
                key = (stock.provider_symbol or stock.symbol).upper()
                row = rows.get(key)
                matched_by_symbol = row is not None
                if row is None and stock.isin:
                    # Follow symbol renames via ISIN.
                    row = isin_index.get(stock.isin)
                if row is None:
                    continue
                seen.add(stock.id)
                if matched_by_symbol and row["isin"] and stock.isin != row["isin"]:
                    result.isin[stock.id] = row["isin"]
                result.add_bar(
                    stock.id,
                    DailyBar(
                        row["trade_date"], row["open"], row["high"], row["low"], row["close"], row["volume"],
                        row["prev_close"],
                    ),
                )

        for stock in stocks:
            if stock.id in seen:
                continue
            if download_errors and files_ok == 0:
                result.errors[stock.symbol] = "bhavcopy download failed: " + "; ".join(download_errors[-3:])
            elif files_ok > 0:
                result.errors[stock.symbol] = "symbol not found in NSE bhavcopy (check symbol/series)"
            # files_ok == 0 and no errors -> every date was a holiday/unpublished: nothing to do.
        if download_errors:
            result.notes.extend(download_errors)
        return result
