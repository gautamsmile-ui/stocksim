"""NSE auto-discovery, indexes and the simulated-price generator."""
from datetime import date
from decimal import Decimal

import httpx

from app.ingestion.base import DailyBar
from app.ingestion.demo import REFERENCE_DATE, DemoProvider
from app.ingestion.http import CachedHttpClient
from app.ingestion.nse import NSEBhavcopyProvider
from app.ingestion.nse_discovery import discover_nse_stocks, pretty_name
from app.ingestion.service import Providers, run_ingestion
from app.models import DailyMarketSnapshot, Exchange, Stock, StockPrice
from tests.conftest import make_stock
from tests.test_ingestion import UDIFF_HEADER, StaticProvider, udiff_row, zipped


def bhav_provider(tmp_path, rows_by_date):
    def handler(req):
        for d, rows in rows_by_date.items():
            if f"{d:%Y%m%d}" in req.url.path:
                return httpx.Response(200, content=zipped("\n".join([UDIFF_HEADER, *rows])))
        return httpx.Response(404)

    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=1)
    return NSEBhavcopyProvider(client, "https://nse.test", today=date(2026, 12, 10))


def test_discovery_adds_eq_stocks_above_threshold(db, tmp_path):
    make_stock(db, "RELIANCE")  # already present -> not duplicated
    d = date(2026, 12, 4)
    rows = [
        udiff_row("2026-12-04", "RELIANCE", "INE002A01018", "1", "1", "1", "1340", "100"),
        udiff_row("2026-12-04", "BIGCO", "INE111A01011", "1", "1", "1", "250.5", "1000").replace("BIGCO LTD", "BIG COMPANY OF INDIA LTD"),
        udiff_row("2026-12-04", "PENNY", "INE222A01011", "1", "1", "1", "99.95", "1000"),
        udiff_row("2026-12-04", "NOTRADE", "INE333A01011", "1", "1", "1", "500", "0"),
        udiff_row("2026-12-04", "TRADEONLY", "INE444A01011", "1", "1", "1", "500", "10", series="BE"),
        udiff_row("2026-12-04", "NIFTYBEES", "INE555A01011", "1", "1", "1", "280", "10").replace("NIFTYBEES LTD", "NIPPON INDIA ETF NIFTY BEES"),
    ]
    # Run on a Sunday: discovery walks back to Friday's file.
    res = discover_nse_stocks(db, bhav_provider(tmp_path, {d: rows}), Decimal("100"), as_of=date(2026, 12, 6))
    assert res.file_date == d
    assert res.added == ["BIGCO"]
    s = db.query(Stock).filter_by(symbol="BIGCO").one()
    assert s.company_name == "Big Company of India Ltd" and s.isin == "INE111A01011" and s.currency == "INR"
    assert db.query(Stock).filter_by(symbol="RELIANCE").count() == 1
    assert res.skipped_funds == 1
    # Running again adds nothing.
    assert discover_nse_stocks(db, bhav_provider(tmp_path, {d: rows}), Decimal("100"), as_of=d).added == []


def test_discovery_with_unreachable_source_adds_nothing(db, tmp_path):
    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(lambda r: httpx.Response(503)), max_retries=1, backoff_base=0)
    res = discover_nse_stocks(db, NSEBhavcopyProvider(client, "https://nse.test"), Decimal("100"), as_of=date(2026, 12, 4))
    assert res.file_date is None and res.added == []


def test_pretty_name():
    assert pretty_name("HDFC BANK LIMITED", "X") == "HDFC Bank Limited"
    assert pretty_name("TATA STEEL LTD.", "X") == "Tata Steel Ltd"
    assert pretty_name(None, "SYM") == "SYM"


def test_international_indexes_are_simulated_and_indian_ones_use_the_index_feed(db):
    kospi = make_stock(db, "KOSPI", exchange=Exchange.INDEX, currency="KRW", reference_price=Decimal("4100"))
    nifty = make_stock(db, "NIFTY50", exchange=Exchange.INDEX, currency="INR", provider_symbol="Nifty 50")
    listed = make_stock(db, "AAPL", exchange=Exchange.NASDAQ)
    us = StaticProvider({"AAPL": []})
    idx = StaticProvider({"NIFTY50": [DailyBar(date(2026, 12, 1), *[Decimal("26000")] * 4, 0)]})
    run = run_ingestion(
        db, market="ALL", providers=Providers(StaticProvider({}), us, idx), start=date(2026, 11, 30), end=REFERENCE_DATE
    )
    assert run.status == "success"
    assert {s for (s,) in db.query(StockPrice.source).filter_by(stock_id=kospi.id).distinct()} == {"demo"}
    snap = db.query(DailyMarketSnapshot).filter_by(stock_id=kospi.id).one()
    assert snap.latest_close == Decimal("4100.00")  # anchored to the reference level
    assert db.query(StockPrice).filter_by(stock_id=nifty.id).one().source == "static"
    assert db.query(StockPrice).filter_by(stock_id=listed.id).count() == 0
    assert kospi.market == "INTL" and nifty.market == "IN"


def test_simulated_prices_are_deterministic_and_reasonable():
    s = Stock(symbol="KO", exchange=Exchange.NYSE, reference_price=Decimal("70"), sim_volatility=Decimal("0.01"))
    a = DemoProvider().series(s, date(2026, 12, 31))
    b = DemoProvider().series(s, date(2027, 1, 15))
    assert a == b[: len(a)]  # extending the range never rewrites history
    ref = next(x for x in a if x.trade_date == REFERENCE_DATE)
    assert ref.close == Decimal("70.00")
    closes = [float(x.close) for x in a[-260:]]
    assert 0.5 * 70 < min(closes) and max(closes) < 1.6 * 70
    assert all(x.trade_date.weekday() < 5 for x in a)
    assert all(x.low <= min(x.open, x.close) and x.high >= max(x.open, x.close) for x in a)


def test_is_fund():
    from app.ingestion.nse_discovery import is_fund

    for fund in ["UTIAMC-MIDCAPBETA", "NIPPONAMC - NETFAUTO", "BARODABNP - BBNPPGOLD", "BFAM - LIQUIDBETF", "TATAAML - NETF"]:
        assert is_fund(fund), fund
    for company in ["HDFC AMC LIMITED", "FEDERAL-MOGUL GOETZE (IND", "THE RAMCO CEMENTS LIMITED", "BAJAJ AUTO LIMITED", "ICICI PRUDENTIAL AMC LTD"]:
        assert not is_fund(company), company


def test_discovery_deactivates_previously_added_funds(db, tmp_path):
    fund = make_stock(db, "MIDCAPBETA", company_name="Utiamc-Midcapbeta", sector=None)
    real = make_stock(db, "FMGOETZE", company_name="Federal-Mogul Goetze (IND", sector=None)
    d = date(2026, 12, 4)
    rows = [udiff_row("2026-12-04", "RELIANCE", "INE002A01018", "1", "1", "1", "1340", "100")]
    res = discover_nse_stocks(db, bhav_provider(tmp_path, {d: rows}), Decimal("100"), as_of=d)
    db.refresh(fund); db.refresh(real)
    assert res.deactivated == ["MIDCAPBETA"] and not fund.is_active and real.is_active


def test_new_listings_are_added_whatever_their_price(db, tmp_path):
    seen = tmp_path / "seen.json"
    d1, d2 = date(2026, 12, 22), date(2026, 12, 23)
    day1 = [
        udiff_row("2026-12-22", "OLDPENNY", "INE600A01011", "1", "1", "1", "40", "1000"),
        udiff_row("2026-12-22", "BIGCO", "INE111A01011", "1", "1", "1", "250", "1000"),
    ]
    # First run only remembers the symbols: the old penny stock stays out.
    res = discover_nse_stocks(db, bhav_provider(tmp_path, {d1: day1}), Decimal("100"), as_of=d1, seen_path=seen)
    assert res.added == ["BIGCO"] and res.new_listings == []
    day2 = day1 + [
        udiff_row("2026-12-23", "CHEAPIPO", "INE700A01011", "1", "1", "1", "45", "50000"),
        udiff_row("2026-12-23", "T2TIPO", "INE800A01011", "1", "1", "1", "60", "50000", series="BE"),
        udiff_row("2026-12-23", "NEWETF", "INE900A01011", "1", "1", "1", "10", "50000").replace("NEWETF LTD", "NIPPON INDIA ETF NEW"),
    ]
    res = discover_nse_stocks(db, bhav_provider(tmp_path / "b", {d2: day2}), Decimal("100"), as_of=d2, seen_path=seen)
    assert sorted(res.added) == ["CHEAPIPO", "T2TIPO"] and sorted(res.new_listings) == ["CHEAPIPO", "T2TIPO"]
    assert db.query(Stock).filter_by(symbol="OLDPENNY").count() == 0
    # Next day they are known, nothing new.
    assert discover_nse_stocks(db, bhav_provider(tmp_path / "b", {d2: day2}), Decimal("100"), as_of=d2, seen_path=seen).added == []
