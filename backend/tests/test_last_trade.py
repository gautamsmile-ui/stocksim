import json
from datetime import date
from pathlib import Path

from app.ingestion.last_trade import export_last_trade
from app.ingestion.nse import parse_bhavcopy

DAY = date(2026, 12, 28)
HEADER = "TradDt,TckrSymb,SctySrs,ISIN,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,TtlTradgVol,FinInstrmNm,FinInstrmTp\n"
CSV = HEADER + (
    "2026-12-28,APOLLOPIPE,EQ,INE126J01016,383.00,460.00,380.00,451.95,438.50,382.55,1000,Apollo Pipes,STK\n"
    "2026-12-28,TCS,EQ,INE467B01029,2480.00,2500.00,2470.00,2492.10,2492.10,2470.00,5000,TCS,STK\n"
)


class FakeNse:
    def __init__(self, content):
        self.content = content

    def _download(self, d):
        if self.content is None:
            raise ConnectionError("offline")
        return self.content


def test_bhavcopy_keeps_last_traded_price_next_to_official_close():
    rows = parse_bhavcopy(CSV.encode(), DAY)
    assert str(rows["APOLLOPIPE"]["close"]) == "451.95"
    assert str(rows["APOLLOPIPE"]["last"]) == "438.50"


def test_export_last_trade_and_fallback_to_cache(tmp_path: Path):
    doc = export_last_trade(tmp_path / "out", FakeNse(CSV.encode()), DAY, tmp_path / "cache")
    assert doc["date"] == "2026-12-28"
    assert doc["prices"] == {"APOLLOPIPE": "438.50", "TCS": "2492.10"}
    assert json.loads((tmp_path / "out" / "last_trade.json").read_text())["prices"]["APOLLOPIPE"] == "438.50"
    # Offline: the cached copy for the same day is reused...
    again = export_last_trade(tmp_path / "out2", FakeNse(None), DAY, tmp_path / "cache")
    assert again["prices"]["APOLLOPIPE"] == "438.50"
    # ...but never a copy from another day.
    other = export_last_trade(tmp_path / "out3", FakeNse(None), date(2026, 12, 29), tmp_path / "cache")
    assert other["prices"] == {}
