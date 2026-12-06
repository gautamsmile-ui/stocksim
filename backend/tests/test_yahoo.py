"""Yahoo chart provider: real U.S. prices, world indexes, splits and 1-day charts."""
import json
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import httpx

from app.ingestion.http import CachedHttpClient
from app.ingestion.service import Providers, run_ingestion
from app.ingestion.yahoo import YahooChartProvider, has_yahoo_ticker, parse_chart, yahoo_symbol
from app.models import CorporateAction, Exchange, Holding, Stock, StockPrice
from app.services import market_service, portfolio_service
from tests.conftest import make_stock

NY_OFF = -18000  # EST


def ts(d: date, hour=14, minute=30) -> int:
    return int(datetime(d.year, d.month, d.day, hour, minute, tzinfo=timezone.utc).timestamp())


def chart(days, closes, splits=None, off=NY_OFF, end=None, hour=14, minute=30):
    body = {
        "meta": {"gmtoffset": off, "exchangeTimezoneName": "America/New_York", "chartPreviousClose": 99.0,
                 "currentTradingPeriod": {"regular": {"start": 0, "end": end or 0}}},
        "timestamp": [ts(d, hour, minute) for d in days],
        "indicators": {"quote": [{"open": closes, "high": [c + 1 for c in closes], "low": [c - 1 for c in closes],
                                  "close": closes, "volume": [1000] * len(closes)}]},
    }
    if splits:
        body["events"] = {"splits": {str(ts(d)): {"date": ts(d), "numerator": n, "denominator": m} for d, n, m in splits}}
    return json.dumps({"chart": {"result": [body], "error": None}}).encode()


def provider(tmp_path, handler, now=None):
    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=1, backoff_base=0)
    return YahooChartProvider(client, "https://yahoo.test/chart/", min_interval=0,
                              now=(lambda: now) if now else None)


def test_symbols():
    assert yahoo_symbol(Stock(symbol="BRK.B", exchange=Exchange.NYSE)) == "BRK-B"
    assert yahoo_symbol(Stock(symbol="TCS", exchange=Exchange.NSE)) == "TCS.NS"
    spx = Stock(symbol="SPX", exchange=Exchange.INDEX, provider_symbol="^GSPC")
    assert yahoo_symbol(spx) == "^GSPC" and has_yahoo_ticker(spx)
    assert has_yahoo_ticker(Stock(symbol="SSEC", exchange=Exchange.INDEX, provider_symbol="000001.SS"))
    nifty = Stock(symbol="NIFTY50", exchange=Exchange.INDEX, provider_symbol="Nifty 50|CNX Nifty")
    assert not has_yahoo_ticker(nifty) and yahoo_symbol(nifty) == "^NSEI"


def test_parse_chart_skips_gaps_and_reads_splits():
    d = [date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3)]
    raw = json.loads(chart(d, [100.0, 101.5, 102.25], splits=[(d[1], 4, 1)]))
    raw["chart"]["result"][0]["indicators"]["quote"][0]["close"][0] = None  # Yahoo leaves holes
    c = parse_chart(json.dumps(raw).encode())
    assert [b.trade_date for b in c.bars] == d[1:]
    assert c.bars[0].close == Decimal("101.5") and c.bars[0].high == Decimal("102.5")
    assert c.splits[0].ex_date == d[1] and c.splits[0].ratio == Decimal("0.25")


def test_us_ingestion_uses_yahoo_reloads_history_on_split_and_rescales_holdings(db, user, tmp_path):
    aapl = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    days = [date(2026, 11, 30) + timedelta(days=i) for i in range(4)]  # Mon-Thu
    calls = []

    def before_split(req):
        calls.append(dict(req.url.params))
        return httpx.Response(200, content=chart(days[:2], [400.0, 404.0]))

    p = provider(tmp_path, before_split)
    run_ingestion(db, market="US", providers=Providers(p, p, None, p), start=days[0], end=days[1])
    portfolio_service.buy(db, user, aapl.id, quantity=Decimal("10"))  # 10 @ 404

    # A 4-for-1 split on day 3: Yahoo now reports the whole history divided by 4.
    def after_split(req):
        calls.append(dict(req.url.params))
        return httpx.Response(200, content=chart(days, [100.0, 101.0, 102.0, 103.0], splits=[(days[2], 4, 1)]))

    p = provider(tmp_path / "b", after_split)
    run = run_ingestion(db, market="US", providers=Providers(p, p, None, p), start=days[2], end=days[3])
    assert run.status == "success"
    assert int(calls[-1]["period1"]) < ts(date(2000, 1, 4))  # full history reloaded after the split
    closes = [r.close for r in db.query(StockPrice).filter_by(stock_id=aapl.id).order_by(StockPrice.trade_date)]
    assert closes == [Decimal("100"), Decimal("101"), Decimal("102"), Decimal("103")]
    act = db.query(CorporateAction).filter_by(stock_id=aapl.id).one()
    assert act.ex_date == days[2] and act.ratio == Decimal("0.25")
    h = db.query(Holding).filter_by(stock_id=aapl.id).one()
    db.refresh(h)
    assert h.quantity == Decimal("40") and h.average_cost_points == Decimal("101")
    # Yahoo rows are already adjusted: the history API must not divide them again.
    hist = market_service.stock_history(db, aapl, "ALL")
    assert [p.close for p in hist.points] == closes


def test_session_still_trading_is_not_stored(tmp_path):
    d1, d2 = date(2026, 12, 3), date(2026, 12, 4)
    close_of_d2 = ts(d2, 21, 0)
    now = datetime.fromtimestamp(close_of_d2 - 3600, timezone.utc)  # an hour before the close
    p = provider(tmp_path, lambda req: httpx.Response(200, content=chart([d1, d2], [10.0, 11.0], end=close_of_d2)), now=now)
    s = Stock(id=1, symbol="KO", exchange=Exchange.NYSE)
    res = p.fetch([s], d1, d2)
    assert [b.trade_date for b in res.bars[1]] == [d1]
    errs = provider(tmp_path / "x", lambda req: httpx.Response(404)).fetch([s], d1, d2).errors
    assert "unknown symbol" in errs["KO"]


def test_intraday_keeps_only_the_requested_session(tmp_path):
    d0, d1 = date(2026, 12, 3), date(2026, 12, 4)
    stamps = [ts(d0, 20, 55), ts(d1, 14, 30), ts(d1, 14, 35), ts(d1, 14, 40)]
    body = {"chart": {"result": [{
        "meta": {"gmtoffset": NY_OFF, "exchangeTimezoneName": "America/New_York"},
        "timestamp": stamps,
        "indicators": {"quote": [{"close": [99.0, 100.0, None, 101.5], "open": [None] * 4, "high": [None] * 4,
                                  "low": [None] * 4, "volume": [0] * 4}]},
    }], "error": None}}
    p = provider(tmp_path, lambda req: httpx.Response(200, content=json.dumps(body).encode()))
    out = p.intraday(Stock(symbol="AAPL", exchange=Exchange.NASDAQ), d1)
    assert out == {"d": "2026-12-04", "tz": "America/New_York", "m": [570, 580], "c": [100.0, 101.5], "pc": 99.0}
