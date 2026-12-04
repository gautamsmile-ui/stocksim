"""Daily ingestion: idempotency, per-symbol failure handling, provider parsing."""
import io
import zipfile
from datetime import date
from decimal import Decimal

import httpx
import pytest

from app.ingestion.alphavantage import AlphaVantageProvider
from app.ingestion.base import DailyBar, FetchResult
from app.ingestion.http import CachedHttpClient
from app.ingestion.nse import NSEBhavcopyProvider, bhavcopy_url, parse_bhavcopy
from app.ingestion.service import Providers, run_ingestion
from app.models import DailyMarketSnapshot, Exchange, StockPrice
from tests.conftest import make_stock

UDIFF_HEADER = (
    "TradDt,BizDt,Sgmt,Src,FinInstrmTp,FinInstrmId,ISIN,TckrSymb,SctySrs,XpryDt,FininstrmActlXpryDt,StrkPric,"
    "OptnTp,FinInstrmNm,OpnPric,HghPric,LwPric,ClsPric,LastPric,PrvsClsgPric,UndrlygPric,SttlmPric,OpnIntrst,"
    "ChngInOpnIntrst,TtlTradgVol,TtlTrfVal,TtlNbOfTxsExctd,SsnId,NewBrdLotQty,Rmks,Rsvd1,Rsvd2,Rsvd3,Rsvd4"
)


def udiff_row(d, sym, isin, o, h, l, c, vol, series="EQ"):
    return (
        f"{d},{d},CM,NSE,STK,1,{isin},{sym},{series},,,,,{sym} LTD,{o},{h},{l},{c},{c},{o},,{c},,,{vol},1,1,F1,1,,,,,"
    )


def zipped(text: str) -> bytes:
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w") as zf:
        zf.writestr("bhav.csv", text)
    return buf.getvalue()


class StaticProvider:
    """Test provider returning fixed bars and optional per-symbol errors."""

    name = "static"

    def __init__(self, bars: dict[str, list[DailyBar]], errors: dict[str, str] | None = None, explode=False):
        self.bars, self.errors, self.explode, self.calls = bars, errors or {}, explode, 0

    def fetch(self, stocks, start, end):
        self.calls += 1
        if self.explode:
            raise RuntimeError("boom")
        r = FetchResult()
        for s in stocks:
            if s.symbol in self.errors:
                r.errors[s.symbol] = self.errors[s.symbol]
                continue
            for b in self.bars.get(s.symbol, []):
                if start <= b.trade_date <= end:
                    r.add_bar(s.id, b)
        return r


def bar(d, c):
    c = Decimal(c)
    return DailyBar(d, c, c, c, c, 100)


D1, D2, D3 = date(2026, 11, 25), date(2026, 11, 26), date(2026, 11, 27)


@pytest.fixture
def universe(db):
    return {
        "RELIANCE": make_stock(db, "RELIANCE"),
        "TCS": make_stock(db, "TCS"),
        "AAPL": make_stock(db, "AAPL", exchange=Exchange.NASDAQ),
    }


def test_ingestion_is_idempotent(db, universe):
    prov = StaticProvider(
        {"RELIANCE": [bar(D1, "100"), bar(D2, "110")], "TCS": [bar(D2, "50")], "AAPL": [bar(D2, "200")]}
    )
    providers = Providers(india=prov, us=prov)
    r1 = run_ingestion(db, providers=providers, start=D1, end=D3)
    r2 = run_ingestion(db, providers=providers, start=D1, end=D3)
    assert r1.status == r2.status == "success"
    assert db.query(StockPrice).count() == 4
    assert db.query(DailyMarketSnapshot).count() == 3
    snap = db.query(DailyMarketSnapshot).filter_by(stock_id=universe["RELIANCE"].id).one()
    assert snap.latest_close == Decimal("110") and snap.change_percent == Decimal("10.0000")


def test_rerun_with_corrected_data_updates_in_place(db, universe):
    run_ingestion(db, providers=Providers(StaticProvider({"TCS": [bar(D2, "50")]}), StaticProvider({})), start=D1, end=D3)
    run_ingestion(db, providers=Providers(StaticProvider({"TCS": [bar(D2, "51")]}), StaticProvider({})), start=D1, end=D3)
    rows = db.query(StockPrice).filter_by(stock_id=universe["TCS"].id).all()
    assert len(rows) == 1 and rows[0].close == Decimal("51")


def test_failure_for_one_symbol_does_not_stop_others(db, universe):
    prov = StaticProvider({"RELIANCE": [bar(D2, "100")], "AAPL": [bar(D2, "200")]}, errors={"TCS": "not found"})
    run = run_ingestion(db, providers=Providers(prov, prov), start=D1, end=D3)
    assert run.status == "partial"
    assert run.symbols_ok == 2 and run.symbols_failed == 1
    assert run.errors == {"TCS": "not found"}
    assert db.query(StockPrice).count() == 2


def test_provider_crash_marks_only_its_market_failed(db, universe):
    run = run_ingestion(
        db,
        providers=Providers(india=StaticProvider({}, explode=True), us=StaticProvider({"AAPL": [bar(D2, "1")]})),
        start=D1,
        end=D3,
    )
    assert run.status == "partial"
    assert set(run.errors) == {"RELIANCE", "TCS"}
    assert db.query(StockPrice).count() == 1


def test_no_new_trading_day_retains_latest_close(db, universe):
    prov = StaticProvider({"RELIANCE": [bar(D1, "100"), bar(D2, "120")]})
    run_ingestion(db, market="IN", providers=Providers(prov, prov), start=D1, end=D2)
    # Next run: weekend / holiday, provider has nothing new.
    run = run_ingestion(db, market="IN", providers=Providers(StaticProvider({}), prov), start=D3, end=D3)
    assert run.status == "success"
    snaps = db.query(DailyMarketSnapshot).filter_by(stock_id=universe["RELIANCE"].id).all()
    assert len(snaps) == 1 and snaps[0].latest_close == Decimal("120") and snaps[0].snapshot_date == D2


def test_market_filter_only_touches_that_market(db, universe):
    ind, us = StaticProvider({"TCS": [bar(D2, "1")]}), StaticProvider({"AAPL": [bar(D2, "1")]})
    run_ingestion(db, market="US", providers=Providers(ind, us), start=D1, end=D3)
    assert ind.calls == 0 and us.calls == 1


# ----------------------------------------------------------------------------- NSE bhavcopy
def test_parse_udiff_bhavcopy_prefers_eq_series():
    text = "\n".join(
        [
            UDIFF_HEADER,
            udiff_row("2026-11-27", "RELIANCE", "INE002A01018", "1400", "1420", "1390", "1410.5", "123456"),
            udiff_row("2026-11-27", "RELIANCE", "INE002A01018", "1", "1", "1", "1", "1", series="BL"),
            udiff_row("2026-11-27", "SOMEBOND", "INE000000000", "1", "1", "1", "1", "1", series="N1"),
        ]
    )
    rows = parse_bhavcopy(zipped(text), D3)
    assert set(rows) == {"RELIANCE"}
    r = rows["RELIANCE"]
    assert r["close"] == Decimal("1410.5") and r["volume"] == 123456 and r["isin"] == "INE002A01018"
    assert r["trade_date"] == D3


def test_parse_legacy_bhavcopy():
    text = (
        "SYMBOL,SERIES,OPEN,HIGH,LOW,CLOSE,LAST,PREVCLOSE,TOTTRDQTY,TOTTRDVAL,TIMESTAMP,TOTALTRADES,ISIN,\n"
        "TCS,EQ,3500,3550,3480,3540,3541,3490,1000,1,03-JAN-2024,10,INE467B01029,\n"
    )
    rows = parse_bhavcopy(zipped(text), date(2024, 1, 3))
    assert rows["TCS"]["close"] == Decimal("3540") and rows["TCS"]["trade_date"] == date(2024, 1, 3)


def test_bhavcopy_url_formats():
    assert bhavcopy_url("https://x", D3).endswith("/content/cm/BhavCopy_NSE_CM_0_0_0_20261127_F_0000.csv.zip")
    assert bhavcopy_url("https://x", date(2024, 1, 3)).endswith("/EQUITIES/2024/JAN/cm03JAN2024bhav.csv.zip")


def test_nse_provider_handles_holidays_symbols_and_isin(db, tmp_path):
    rel = make_stock(db, "RELIANCE")
    renamed = make_stock(db, "OLDNAME", isin="INE999X01011")  # renamed on exchange, matched by ISIN
    missing = make_stock(db, "NOSUCH")
    files = {
        D2: [udiff_row("2026-11-26", "RELIANCE", "INE002A01018", "1", "2", "1", "1.5", "10"),
             udiff_row("2026-11-26", "NEWNAME", "INE999X01011", "5", "5", "5", "5", "10")],
        D3: [udiff_row("2026-11-27", "RELIANCE", "INE002A01018", "1", "2", "1", "1.8", "10")],
    }

    def handler(req: httpx.Request):
        for d, rows in files.items():
            if f"{d:%Y%m%d}" in req.url.path:
                return httpx.Response(200, content=zipped("\n".join([UDIFF_HEADER, *rows])))
        return httpx.Response(404)  # D1 -> holiday

    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=1)
    res = NSEBhavcopyProvider(client, "https://nse.test", today=date(2026, 12, 1)).fetch([rel, renamed, missing], D1, D3)
    assert [b.close for b in res.bars[rel.id]] == [Decimal("1.5"), Decimal("1.8")]
    assert res.bars[renamed.id][0].close == Decimal("5")
    assert res.isin[rel.id] == "INE002A01018"
    assert "NOSUCH" in res.errors and "RELIANCE" not in res.errors
    assert any("2026-11-25" in n for n in res.notes)


def test_nse_download_failure_is_per_symbol_error(db, tmp_path):
    s = make_stock(db, "RELIANCE")
    client = CachedHttpClient(
        tmp_path, transport=httpx.MockTransport(lambda r: httpx.Response(503)), max_retries=2, backoff_base=0
    )
    res = NSEBhavcopyProvider(client, "https://nse.test").fetch([s], D3, D3)
    assert "RELIANCE" in res.errors and "download failed" in res.errors["RELIANCE"]


# ----------------------------------------------------------------------------- Alpha Vantage
def av_payload(closes: dict[str, str]):
    return {
        "Meta Data": {"2. Symbol": "AAPL"},
        "Time Series (Daily)": {
            d: {"1. open": c, "2. high": c, "3. low": c, "4. close": c, "5. volume": "1000"} for d, c in closes.items()
        },
    }


def make_av(tmp_path, handler, **kw):
    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=1)
    return AlphaVantageProvider(client, "KEY", base_url="https://av.test/query", min_interval=0, sleep=lambda s: None, **kw)


def test_alpha_vantage_parse_and_cache(db, tmp_path):
    s = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    calls = []

    def handler(req):
        calls.append(req.url.params["symbol"])
        return httpx.Response(200, json=av_payload({"2026-11-26": "230.1", "2026-11-27": "232.5", "2026-10-01": "200"}))

    av = make_av(tmp_path, handler)
    res = av.fetch([s], D1, D3)
    assert [b.close for b in res.bars[s.id]] == [Decimal("230.1"), Decimal("232.5")]
    av.fetch([s], D1, D3)
    assert calls == ["AAPL"]  # second fetch served from cache


def test_alpha_vantage_errors_are_per_symbol_and_budget_respected(db, tmp_path):
    a = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    bad = make_stock(db, "BADSYM", exchange=Exchange.NYSE)
    c = make_stock(db, "MSFT", exchange=Exchange.NASDAQ)

    def handler(req):
        sym = req.url.params["symbol"]
        if sym == "BADSYM":
            return httpx.Response(200, json={"Error Message": "Invalid API call."})
        return httpx.Response(200, json=av_payload({"2026-11-27": "10"}))

    av = make_av(tmp_path, handler, daily_limit=2)
    res = av.fetch([a, bad, c], D1, D3)
    assert a.id in res.bars
    assert "Invalid API call" in res.errors["BADSYM"]
    assert "budget" in res.errors["MSFT"]  # third request would exceed daily limit of 2


def test_alpha_vantage_premium_full_falls_back_to_compact(db, tmp_path):
    s = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    seen = []

    def handler(req):
        seen.append(req.url.params["outputsize"])
        if req.url.params["outputsize"] == "full":
            return httpx.Response(200, json={"Information": "outputsize=full is a premium feature."})
        return httpx.Response(200, json=av_payload({"2026-11-27": "10"}))

    res = make_av(tmp_path, handler).fetch([s], date(2025, 11, 27), D3)
    assert seen == ["full", "compact"] and res.bars[s.id][0].close == Decimal("10")


def test_alpha_vantage_missing_key(db, tmp_path):
    s = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    client = CachedHttpClient(tmp_path)
    res = AlphaVantageProvider(client, "").fetch([s], D1, D3)
    assert "ALPHA_VANTAGE_API_KEY" in res.errors["AAPL"]


def test_http_client_retries_then_succeeds(tmp_path):
    attempts = {"n": 0}

    def handler(req):
        attempts["n"] += 1
        return httpx.Response(500) if attempts["n"] < 3 else httpx.Response(200, content=b"ok")

    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=3, backoff_base=0)
    assert client.get_bytes("https://x.test/a")[0] == b"ok" and attempts["n"] == 3


def test_demo_provider_refused_in_production(monkeypatch):
    from app.config import Settings
    from app.ingestion.service import build_providers

    s = Settings(app_env="production", market_data_mode="demo", secret_key="x" * 40)
    with pytest.raises(RuntimeError):
        build_providers(s)
    with pytest.raises(RuntimeError):
        s.assert_safe()


def test_alpha_vantage_compact_only_when_full_disabled(db, tmp_path):
    s = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    seen = []

    def handler(req):
        seen.append(req.url.params["outputsize"])
        return httpx.Response(200, json=av_payload({"2026-11-27": "10"}))

    make_av(tmp_path, handler, allow_full=False).fetch([s], date(2025, 11, 27), D3)
    assert seen == ["compact"]


def test_nse_gives_up_after_consecutive_failures(db, tmp_path):
    s = make_stock(db, "RELIANCE")
    calls = []

    def handler(req):
        calls.append(req.url.path)
        return httpx.Response(503)

    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=1, backoff_base=0)
    res = NSEBhavcopyProvider(client, "https://nse.test").fetch([s], date(2026, 1, 1), D3)
    assert len(calls) == 5
    assert "download failed" in res.errors["RELIANCE"]
