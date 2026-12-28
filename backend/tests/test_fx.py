import json
from pathlib import Path

from app.ingestion.fx import export_fx


class FakeYahoo:
    def __init__(self, prices):
        self.prices = prices
        self.asked = []

    def _get(self, symbol, params):
        self.asked.append(symbol)
        cur = symbol[:3]
        if cur not in self.prices:
            raise ValueError("No data found")
        meta = {"regularMarketPrice": self.prices[cur], "regularMarketTime": 1798465748}
        return json.dumps({"chart": {"result": [{"meta": meta}]}}).encode()


def test_export_fx_writes_rates_with_timestamps(tmp_path: Path):
    doc = export_fx(tmp_path / "out", FakeYahoo({"USD": 93.48}), {"INR", "USD"}, tmp_path / "cache")
    assert doc["base"] == "INR"
    assert doc["rates"]["USD"]["rate"] == "93.480000"
    assert doc["rates"]["USD"]["as_of"].startswith("2026-12-28T")
    assert "INR" not in doc["rates"]
    assert json.loads((tmp_path / "out" / "fx.json").read_text()) == doc


def test_missing_rate_uses_cached_value_or_is_left_out(tmp_path: Path):
    export_fx(tmp_path / "out", FakeYahoo({"USD": 90.0}), {"USD"}, tmp_path / "cache")
    # Yahoo down: USD keeps the last saved rate (and its old timestamp); HKD was never known.
    doc = export_fx(tmp_path / "out", FakeYahoo({}), {"USD", "HKD"}, tmp_path / "cache")
    assert doc["rates"]["USD"]["rate"] == "90.000000"
    assert "HKD" not in doc["rates"]
    # No provider and no cache: no rates at all, never a 1:1 fallback.
    doc = export_fx(tmp_path / "out2", None, {"USD"}, None)
    assert doc["rates"] == {}
