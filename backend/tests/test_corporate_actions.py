"""Corporate actions (splits/bonuses/demergers), deep history backfill and adjusted exports."""
from datetime import date, timedelta
from decimal import Decimal

import httpx

from app.ingestion.corporate_actions import action_ratio, actions_for, adjust_bars
from app.ingestion.http import CachedHttpClient
from app.ingestion.nse import NSEBhavcopyProvider
from app.ingestion.nse_history import current_frontier, deep_backfill, thin_old_rows
from app.ingestion.nse_index import NSEIndexProvider, bar_for, parse_index_file
from app.ingestion.service import Providers, run_ingestion
from app.models import CorporateAction, DailyMarketSnapshot, Exchange, Holding, MarketDay, Stock, StockPrice
from app.services import market_service, portfolio_service
from tests.conftest import make_stock, set_prices
from tests.test_ingestion import UDIFF_HEADER, udiff_row, zipped

INDEX_HEADER = (
    "Index Name,Index Date,Open Index Value,High Index Value,Low Index Value,Closing Index Value,"
    "Points Change,Change(%),Volume,Turnover (Rs. Cr.),P/E,P/B,Div Yield"
)


def row(d: date, sym, isin, prev, close):
    # udiff_row writes PrvsClsgPric = open, so "open" carries the reported previous close.
    return udiff_row(d.isoformat(), sym, isin, prev, close, close, close, "1000")


def providers_for(tmp_path, files: dict[date, list[str]], index_files: dict[date, str] | None = None, today=date(2026, 12, 10)):
    index_files = index_files or {}

    def handler(req):
        path = req.url.path
        if "/indices/" in path:
            for d, text in index_files.items():
                if f"{d:%d%m%Y}" in path:
                    return httpx.Response(200, content=text.encode())
            return httpx.Response(404)
        for d, rows in files.items():
            if f"{d:%Y%m%d}" in path or f"cm{d:%d}{d:%b}{d:%Y}".upper() in path.upper():
                return httpx.Response(200, content=zipped("\n".join([UDIFF_HEADER, *rows])))
        return httpx.Response(404)

    client = CachedHttpClient(tmp_path, transport=httpx.MockTransport(handler), max_retries=1, backoff_base=0)
    return (
        NSEBhavcopyProvider(client, "https://nse.test", today=today),
        NSEIndexProvider(client, "https://nse.test", today=today),
    )


def test_action_ratio():
    assert action_ratio(Decimal("100"), Decimal("100")) is None
    assert action_ratio(Decimal("100.3"), Decimal("100")) is None  # within 0.5%: noise
    assert action_ratio(Decimal("200"), Decimal("1000")) == Decimal("0.2")  # 1:5 split
    assert action_ratio(Decimal("1000"), Decimal("100")) == Decimal("10")  # 10:1 consolidation
    assert action_ratio(None, Decimal("100")) is None
    assert action_ratio(Decimal("0.5"), Decimal("1000")) is None  # implausible glitch


def test_adjust_bars_scales_history_before_ex_date():
    class B:
        def __init__(self, d, c, v=100):
            self.trade_date, self.open, self.high, self.low, self.close, self.volume = d, c, c, c, c, v

    bars = [B(date(2026, 1, 1), Decimal("1000")), B(date(2026, 1, 2), Decimal("1100")), B(date(2026, 1, 5), Decimal("230"))]
    adj = adjust_bars(bars, [(date(2026, 1, 5), Decimal("0.2"))])
    assert [b.c for b in adj] == [Decimal("200.0000"), Decimal("220.0000"), Decimal("230")]
    assert adj[0].v == 500  # volume scales inversely
    # Two actions compound for the oldest bar.
    adj2 = adjust_bars(bars, [(date(2026, 1, 2), Decimal("0.5")), (date(2026, 1, 5), Decimal("0.2"))])
    assert adj2[0].c == Decimal("100.0000") and adj2[1].c == Decimal("220.0000")


def test_daily_ingestion_detects_split_and_rescales_holdings(db, user, tmp_path):
    d1, d2, d3 = date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3)
    s = make_stock(db, "HUL", isin="INE030A01027")
    prov, idx = providers_for(
        tmp_path,
        {
            d1: [row(d1, "HUL", "INE030A01027", "990", "1000")],
            d2: [row(d2, "HUL", "INE030A01027", "1000", "1010")],
        },
    )
    run_ingestion(db, market="IN", providers=Providers(prov, prov, idx), start=d1, end=d2)
    portfolio_service.buy(db, user, s.id, quantity=Decimal("10"))  # 10 @ 1010
    h = db.query(Holding).filter_by(stock_id=s.id).one()
    cost_before = h.quantity * h.average_cost_points
    assert h.adjusted_through == d2
    # Day 3: 1:5 split. NSE reports the previous close already adjusted (1010 / 5 = 202).
    prov, idx = providers_for(tmp_path / "b", {d3: [row(d3, "HUL", "INE030A01028", "202", "210")]})
    run = run_ingestion(db, market="IN", providers=Providers(prov, prov, idx), start=d3, end=d3)
    assert "corporate action" in (run.message or "")
    act = db.query(CorporateAction).filter_by(stock_id=s.id).one()
    assert act.ex_date == d3 and act.ratio == Decimal("0.2")
    h = db.query(Holding).filter_by(stock_id=s.id).one()
    db.refresh(h)
    assert h.quantity == Decimal("50") and h.adjusted_through == d3
    assert abs(h.quantity * h.average_cost_points - cost_before) < Decimal("0.0001")  # value preserved
    # Day change uses the reported previous close: +3.96%, not -79%.
    snap = db.query(DailyMarketSnapshot).filter_by(stock_id=s.id, snapshot_date=d3).one()
    assert snap.previous_close == Decimal("202") and snap.change_percent > 0
    # History API returns adjusted prices.
    hist = market_service.stock_history(db, s, "ALL")
    assert [p.close for p in hist.points] == [Decimal("200.0000"), Decimal("202.0000"), Decimal("210")]


def test_detection_skips_pairs_with_unchecked_days(db, tmp_path):
    s = make_stock(db, "GAP")
    # Rows exist for Mon and Fri but Tue-Thu were never downloaded: cannot trust the pair.
    set_prices(db, s, [(date(2026, 11, 30), "100")])
    from app.ingestion.corporate_actions import detect_recent

    db.add(StockPrice(stock_id=s.id, trade_date=date(2026, 12, 4), open=50, high=50, low=50, close=50, volume=1, prev_close=50, source="t"))
    db.commit()
    assert detect_recent(db, [s.id], date(2026, 12, 1)) == 0
    for d in (date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3)):
        db.add(MarketDay(exchange="NSE", day=d, status="holiday"))
    db.commit()
    assert detect_recent(db, [s.id], date(2026, 12, 1)) == 1


def _weekdays(start: date, end: date):
    d = start
    while d <= end:
        if d.weekday() < 5:
            yield d
        d += timedelta(days=1)


def test_deep_backfill_walks_back_follows_renames_and_is_resumable(db, tmp_path):
    hul = make_stock(db, "HINDUNILVR", isin="INE030A01027")
    nifty = make_stock(db, "NIFTY50", exchange=Exchange.INDEX, currency="INR", provider_symbol="Nifty 50|CNX Nifty")
    sensex = make_stock(db, "SENSEX", exchange=Exchange.INDEX, currency="INR", provider_symbol="DERIVED:Nifty 50|CNX Nifty:3.3")
    today = date(2026, 1, 30)
    days = list(_weekdays(date(2026, 1, 1), date(2026, 1, 29)))
    holiday = date(2026, 1, 26)
    split_day = date(2026, 1, 12)
    files, index_files = {}, {}
    price = Decimal("1000")
    for d in days:
        if d == holiday:
            continue
        prev = price
        if d == split_day:
            prev = price / 2  # 1:2 split
            price = price / 2
        price += 1
        # Renamed on the 8th (same ISIN); the split on the 12th changed the ISIN but not the symbol.
        sym = "HINDLEVER" if d < date(2026, 1, 8) else "HINDUNILVR"
        isin = "INE030A01019" if d < split_day else "INE030A01027"
        rows = [row(d, sym, isin, str(prev), str(price))]
        if d < date(2026, 1, 5):
            # An unrelated company once used today's symbol: must never be attached.
            rows.append(row(d, "HINDUNILVR", "INE999Z01011", "5", "5"))
        files[d] = rows
        name = "CNX Nifty" if d < date(2026, 1, 15) else "Nifty 50"
        index_files[d] = f"{INDEX_HEADER}\n{name},{d:%d-%m-%Y},100,110,90,105,5,5,1000,1,20,3,1.2\n"
    prov, idx = providers_for(tmp_path, files, index_files, today=today)

    # First run with a tiny budget stops early; the second resumes from the frontier.
    r1 = deep_backfill(db, prov, idx, start=date(2026, 1, 1), budget_seconds=0, today=today)
    assert not r1.done and r1.stopped_by == "time budget"
    r2 = deep_backfill(db, prov, idx, start=date(2026, 1, 1), budget_seconds=60, daily_days=14, today=today)
    assert r2.done and current_frontier(db) == date(2026, 1, 1)
    assert db.query(MarketDay).filter_by(day=holiday).one().status == "holiday"

    rows = db.query(StockPrice).filter_by(stock_id=hul.id).order_by(StockPrice.trade_date).all()
    assert rows[0].trade_date == date(2026, 1, 1)  # followed HINDLEVER -> HINDUNILVR via ISIN
    assert all(r.close > 100 for r in rows)  # the unrelated "HINDUNILVR" (price 5) was never used
    acts = actions_for(db, hul.id)
    assert acts == [(split_day, Decimal("0.5"))] or [(d, r.quantize(Decimal("0.0001"))) for d, r in acts] == [
        (split_day, Decimal("0.5000"))
    ]
    adj = adjust_bars(rows, acts)
    assert all(b.c < 600 for b in adj)  # no fake 50% crash in the adjusted series
    # Indexes: daily within the recent window, one row per week before it; old name aliases work.
    nifty_rows = db.query(StockPrice).filter_by(stock_id=nifty.id).all()
    assert nifty_rows and all(r.close == Decimal("105") for r in nifty_rows)
    assert db.query(StockPrice).filter_by(stock_id=sensex.id).first().close == Decimal("346.50")

    # Thinning keeps the last row of each week (and the oldest row) before the cutoff.
    before = db.query(StockPrice).filter_by(stock_id=hul.id).count()
    thin_old_rows(db, date(2026, 1, 19))
    kept = [r.trade_date for r in db.query(StockPrice).filter_by(stock_id=hul.id).order_by(StockPrice.trade_date)]
    assert len(kept) < before
    old = [d for d in kept if d < date(2026, 1, 19)]
    assert old[0] == date(2026, 1, 1)
    assert len({d.isocalendar()[1] for d in old[1:]}) == len(old[1:])


def test_index_file_parsing_and_derived_index():
    text = f"{INDEX_HEADER}\nNifty 50,04-12-2026,26000,26100,25900,26050.5,50.5,0.19,1,1,22,3.5,1.3\nNifty Bank,04-12-2026,-,-,-,59000,-100,-0.2,1,1,1,1,1\n"
    rows = parse_index_file(text.encode(), date(2026, 12, 4))
    n = rows["nifty 50"]
    assert n.close == Decimal("26050.5") and n.prev_close == Decimal("26000.0") and n.trade_date == date(2026, 12, 4)
    assert rows["nifty bank"].open == Decimal("59000")  # missing OHLC falls back to the close
    sensex = Stock(symbol="SENSEX", exchange=Exchange.INDEX, company_name="S&P BSE Sensex", currency="INR",
                   provider_symbol="DERIVED:Nifty 50:3.28")
    assert bar_for(sensex, rows).close == Decimal("85445.64")


def test_history_payload_is_compact_and_split_into_weekly_and_daily():
    from app.export_static import history_payload
    from app.ingestion.corporate_actions import Bar

    bars = [Bar(date(2020, 1, 3), 1, 1, 1, Decimal("10.5"), 5), Bar(date(2020, 1, 10), 1, 1, 1, Decimal("11"), 5)]
    bars += [Bar(date(2026, 12, 3), Decimal("20"), Decimal("21"), Decimal("19"), Decimal("20.25"), 7),
             Bar(date(2026, 12, 4), Decimal("20"), Decimal("21"), Decimal("19"), Decimal("20.5"), 8)]
    p = history_payload(bars, "nse_bhavcopy", date(2025, 1, 1))
    assert p["d0"] == "2020-01-03" and p["dd"][:2] == [0, 7] and p["dd"][3] == 1
    assert p["c"] == [10.5, 11, 20.25, 20.5] and p["n"] == 2
    assert p["o"] == [20, 20] and p["v"] == [7, 8]


def test_missed_weekend_session_is_not_a_corporate_action(db, tmp_path):
    """A Sunday Muhurat session moves every stock's previous close at once: never an action."""
    stocks = [make_stock(db, f"S{i:02d}", isin=f"INE{i:03d}A01011") for i in range(30)]
    fri, sun, mon = date(2026, 11, 6), date(2026, 11, 8), date(2026, 11, 9)
    files = {
        fri: [row(fri, s.symbol, s.isin, "100", "100") for s in stocks],
        sun: [row(sun, s.symbol, s.isin, "100", "102") for s in stocks],  # special session
        mon: [row(mon, s.symbol, s.isin, "102", "103") for s in stocks],
    }
    # One genuine 1:2 split on Monday as well.
    files[mon][0] = row(mon, "S00", "INE000A01011", "51", "52")
    files[sun][0] = row(sun, "S00", "INE000A01011", "100", "102")
    prov, idx = providers_for(tmp_path, files, today=date(2026, 11, 10))
    # Weekend files are fetched, so the session is seen and only the real split is recorded.
    r = run_ingestion(db, market="IN", providers=Providers(prov, prov, idx), start=fri, end=mon)
    assert db.query(MarketDay).filter_by(day=sun).one().status == "ok"
    assert [(a.stock_id, a.ex_date) for a in db.query(CorporateAction)] == [(stocks[0].id, mon)]

    # If the session had been missed, the market-wide jump is ignored, not recorded 30 times.
    from app.ingestion.corporate_actions import detect_recent, is_marketwide, purge_marketwide_actions

    assert is_marketwide(30, 30) and not is_marketwide(1, 30) and not is_marketwide(3, 2000)
    db.query(CorporateAction).delete()
    db.query(StockPrice).filter_by(trade_date=sun).delete()
    db.query(MarketDay).filter_by(day=sun).update({"status": "holiday"})
    db.commit()
    detect_recent(db, [s.id for s in stocks], fri)
    assert db.query(CorporateAction).count() == 0
    # Bad rows stored by an older version are purged.
    for s in stocks:
        db.add(CorporateAction(stock_id=s.id, ex_date=mon, ratio=Decimal("1.02")))
    db.add(CorporateAction(stock_id=stocks[0].id, ex_date=fri, ratio=Decimal("0.5")))
    db.commit()
    assert purge_marketwide_actions(db) == 30
    assert db.query(CorporateAction).count() == 1
