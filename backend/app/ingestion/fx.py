"""Exchange rates into the app's balance currency (INR) for the static edition.

The balance is in Indian rupees. Prices of U.S. stocks (USD) and foreign
indexes (HKD, JPY, ...) are converted with the latest rate from Yahoo
Finance's ``<CUR>INR=X`` quote. The static app reads ``fx.json`` and refuses
trades in a currency whose rate is missing, rather than assuming 1:1.
"""
from __future__ import annotations

import json
import logging
from datetime import datetime, timezone
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

log = logging.getLogger(__name__)

BASE = "INR"
RATE_Q = Decimal("0.000001")


def fetch_rate(provider, currency: str) -> dict | None:
    """Latest ``currency``→INR rate with the time Yahoo quoted it, or None."""
    try:
        meta = (json.loads(provider._get(f"{currency}{BASE}=X", {"range": "5d", "interval": "1d"}))["chart"]["result"][0]["meta"])
        price, at = meta.get("regularMarketPrice"), meta.get("regularMarketTime")
        if not price or price <= 0 or not at:
            return None
        rate = Decimal(repr(float(price))).quantize(RATE_Q, ROUND_HALF_UP)
        return {"rate": str(rate), "as_of": datetime.fromtimestamp(int(at), timezone.utc).isoformat(), "source": "yahoo"}
    except Exception as e:  # network, parse or "no data" errors: the currency stays unavailable
        log.warning("FX %s%s unavailable: %s", currency, BASE, e)
        return None


def export_fx(out: Path, provider, currencies: set[str], cache_dir: Path | None = None) -> dict:
    """Write ``out/fx.json``. A rate that cannot be fetched now falls back to the last
    one saved in ``cache_dir`` (with its original timestamp, so the app can judge its age)."""
    cached: dict = {}
    cache = cache_dir / "fx.json" if cache_dir else None
    if cache and cache.exists():
        try:
            cached = json.loads(cache.read_text()).get("rates", {})
        except (ValueError, OSError):
            cached = {}
    rates: dict[str, dict] = {}
    for cur in sorted(c for c in currencies if c and c != BASE):
        r = fetch_rate(provider, cur) if provider is not None else None
        if r is None and cur in cached:
            r = cached[cur]
        if r is not None:
            rates[cur] = r
    doc = {"base": BASE, "generated_at": datetime.now(timezone.utc).isoformat(), "rates": rates}
    out.mkdir(parents=True, exist_ok=True)
    (out / "fx.json").write_text(json.dumps(doc, indent=1))
    if cache:
        cache.parent.mkdir(parents=True, exist_ok=True)
        cache.write_text(json.dumps(doc, indent=1))
    return doc
