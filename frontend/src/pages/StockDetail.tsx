import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { date, dateTime } from "../lib/format";
import { aheadBehind, amount, changeSentence, direction, gainDirection, sharesWords, toneOf, arrow } from "../lib/plain";
import { isUnusualMove } from "../lib/tradingConfig";
import { Change, Empty, ErrorBox, ExchangeBadge, Spinner, UnreliableBadge } from "../components/ui";
import PriceChart from "../components/PriceChart";
import TradePanel from "../components/TradePanel";
import TransactionsTable from "../components/TransactionsTable";
import SellDialog from "../components/SellDialog";
import type { Holding } from "../lib/types";

const RANGES = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "ALL"];
const RANGE_LABEL: Record<string, string> = { "1D": "1 day", "1W": "1 week", "1M": "1 month", "3M": "3 months", "6M": "6 months", "1Y": "1 year", "5Y": "5 years", ALL: "All" };
const OVER: Record<string, string> = { "1D": "Over that day", "1W": "Over the last week", "1M": "Over the last month", "3M": "Over the last 3 months", "6M": "Over the last 6 months", "1Y": "Over the last year", "5Y": "Over the last 5 years", ALL: "Over all the time we have" };
const SOURCES: Record<string, string> = {
  nse_bhavcopy: "the National Stock Exchange of India. Older prices are changed to match when a company splits its shares",
  nse_indices: "the National Stock Exchange of India",
  yahoo: "Yahoo Finance. Older prices are changed to match when a company splits its shares",
  yahoo_intraday: "Yahoo Finance, every 5 minutes",
  alpha_vantage: "Alpha Vantage",
  demo: "practice prices (not real market data)",
};

export default function StockDetail() {
  const { exchange = "", symbol = "" } = useParams();
  const [range, setRange] = useState("1Y");
  const [selling, setSelling] = useState<Holding | null>(null);
  const stock = useQuery({ queryKey: ["stock", exchange, symbol], queryFn: () => api.stock(exchange, symbol) });
  const history = useQuery({ queryKey: ["history", exchange, symbol, range], queryFn: () => api.history(exchange, symbol, range) });
  const stockId = stock.data?.id;
  const holding = useQuery({ queryKey: ["holding", stockId], queryFn: () => api.holding(stockId!), enabled: !!stockId });
  const portfolio = useQuery({ queryKey: ["portfolio"], queryFn: api.portfolio });
  const txns = useQuery({ queryKey: ["transactions", "stock", stockId], queryFn: () => api.transactions({ stock_id: stockId, page_size: 10 }), enabled: !!stockId });

  if (stock.isLoading) return <Spinner />;
  if (stock.error) return <ErrorBox error={stock.error} />;
  const s = stock.data!;
  const pts = history.data?.points ?? [];
  const last = pts[pts.length - 1];
  const rangeHigh = pts.length ? Math.max(...pts.map((p) => Number(p.high))) : null;
  const rangeLow = pts.length ? Math.min(...pts.map((p) => Number(p.low))) : null;
  const intraday = history.data?.source === "yahoo_intraday";
  const prevClose = intraday && history.data?.prev_close ? Number(history.data.prev_close) : null;
  const base = prevClose ?? (pts.length ? Number(pts[0].close) : null);
  const rangeReturn = base && pts.length && (prevClose || pts.length > 1) ? ((Number(last.close) - base) / base) * 100 : null;
  const h = holding.data;
  // The change under the price follows the chosen range: the last day for "1 day", otherwise
  // the latest price compared with the first price of the range.
  const daily = range === "1D";
  const from = !daily && pts.length > 1 ? pts[0] : null;
  const overLabel = !daily && range !== "ALL" && s.first_date && pts.length && pts[0].trade_date.slice(0, 10) <= s.first_date
    ? "Since its first day of trading" : OVER[range];
  const headPct = daily
    ? s.quote.change_percent
    : from && Number(from.close) > 0 && s.quote.latest_close
      ? ((Number(s.quote.latest_close) - Number(from.close)) / Number(from.close)) * 100
      : null;

  return (
    <div className="space-y-4">
      <Link to="/markets" className="text-sm font-bold text-brand-700 hover:underline">← Find shares</Link>
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl">{s.symbol}</h1>
            <ExchangeBadge exchange={s.exchange} />
            {!s.is_active && <span className="pill bg-slate-200 text-slate-600">Cannot be bought now</span>}
            {s.source === "demo" && <span className="pill bg-amber-100 text-amber-800">Practice prices</span>}
          </div>
          <p className="font-semibold text-slate-600">{s.company_name}</p>
          {s.exchange === "INDEX" && (
            <p className="mt-1 max-w-xl rounded-xl bg-teal-50 px-3 py-1.5 text-xs text-teal-800">
              This is an index: one number that shows how a group of big companies is doing together. In this app, 1 unit costs the same as that number.
              {s.derived_from && ` This number is worked out from ${s.derived_from}, so it is close to, but not the same as, the official one.`}
              {s.source === "demo" && " This number is made up for practice."}
            </p>
          )}
          <p className="text-xs text-slate-500">
            {s.sector ?? (s.exchange === "INDEX" ? "Index" : "Company")}
          </p>
        </div>
        <div className="text-right">
          <div className="text-xs text-slate-500">Price of 1 share{s.last_trade ? " (official closing price)" : ""}</div>
          <div className="text-3xl font-extrabold tabular-nums">{amount(s.quote.latest_close, s.currency)}</div>
          {s.currency !== "INR" && s.fx !== undefined && (
            <div className="text-sm font-semibold text-slate-600">
              {s.fx ? `That is about ${amount(Number(s.quote.latest_close) * Number(s.fx.rate))} in rupees` : "Dollar to rupee rate missing right now"}
            </div>
          )}
          <div className="text-xs text-slate-500">Price from {date(s.quote.snapshot_date)}</div>
          {daily ? (
            <>
              <Change pct={s.quote.change_percent} long className="text-sm font-semibold" />
              <div className="text-xs text-slate-500">compared with the day before ({amount(s.quote.previous_close, s.currency)})</div>
            </>
          ) : history.isLoading ? (
            <div className="text-sm text-slate-500">Working out the change…</div>
          ) : from ? (
            <>
              <div className="text-xs font-semibold text-slate-500">
                {overLabel}
              </div>
              <Change pct={headPct} long className="text-sm font-semibold" />
              <div className="text-xs text-slate-500">compared with {amount(from.close, s.currency)} on {date(from.trade_date.slice(0, 10))}</div>
            </>
          ) : (
            <div className="text-sm text-slate-500">Not enough past prices for this time.</div>
          )}
          {s.last_trade && (() => {
            const last = Number(s.last_trade.price);
            const prev = Number(s.quote.previous_close);
            const same = Math.round(last) === Math.round(Number(s.quote.latest_close));
            const pct = prev > 0 ? ((last - prev) / prev) * 100 : null;
            return (
              <div className="mt-2 ml-auto max-w-xs rounded-xl bg-slate-50 px-3 py-2 text-left text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="text-slate-500">Last trade of the day</span>
                  <span className="font-bold tabular-nums">{amount(last, s.currency)}</span>
                </div>
                {same ? (
                  <p className="text-xs text-slate-500">Same as the closing price above.</p>
                ) : (
                  <>
                    {pct !== null && daily && <Change pct={pct} long className="text-xs font-semibold" />}
                    <p className="mt-1 text-xs text-slate-500">
                      Google and many other websites show this price. The price above is the official closing price
                      from the stock exchange, and it is the one used when you buy or sell here.
                    </p>
                  </>
                )}
              </div>
            );
          })()}
          {s.currency !== "INR" && s.fx && (
            <div className="text-xs text-slate-500">$1 = {amount(s.fx.rate)} {s.fx.as_of ? `(rate from ${dateTime(s.fx.as_of)})` : ""}</div>
          )}
          {isUnusualMove(s.quote.change_percent) && (
            <div className="mt-1 flex justify-end"><UnreliableBadge /></div>
          )}
        </div>
      </div>

      {selling && portfolio.data && <SellDialog holding={selling} available={portfolio.data.available_points} onClose={() => setSelling(null)} />}
      <div className="grid gap-4 lg:grid-cols-3">
        <div className="min-w-0 space-y-4 lg:col-span-2">
          <div className="card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="text-lg">How the price changed <span className="text-sm font-semibold text-slate-500">({intraday ? `every 5 minutes on ${date(pts[0]?.trade_date.slice(0, 10))}` : range === "1D" ? "the last two days" : ["5Y", "ALL"].includes(range) ? "one price a week, then one a day for the last 2 years" : "one price a day"})</span></h2>
              <div className="flex overflow-x-auto rounded-lg bg-slate-100 p-1 text-xs font-medium">
                {RANGES.map((r) => (
                  <button key={r} onClick={() => setRange(r)} className={`rounded-md px-2.5 py-1 ${range === r ? "bg-surface shadow-sm" : "text-slate-500"}`}>{RANGE_LABEL[r] ?? r}</button>
                ))}
              </div>
            </div>
            {history.isLoading ? <Spinner /> : history.error ? <ErrorBox error={history.error} /> : pts.length ? <PriceChart data={pts} intraday={intraday} session={history.data?.session} prevClose={prevClose} currency={s.currency} /> : <Empty>No past prices yet.</Empty>}
            {pts.length > 0 && (
              <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Highest price</dt><dd className="font-bold tabular-nums">{amount(rangeHigh, s.currency)}</dd></div>
                <div><dt className="text-slate-500">Lowest price</dt><dd className="font-bold tabular-nums">{amount(rangeLow, s.currency)}</dd></div>
                <div className="col-span-2"><dt className="text-slate-500">{overLabel}</dt>
                  <dd className={`font-bold ${toneOf(direction(rangeReturn))}`}><span aria-hidden="true">{arrow(direction(rangeReturn))} </span>{changeSentence(rangeReturn)}</dd></div>
              </dl>
            )}
            {intraday && history.data?.note && <p className="mt-2 text-xs font-semibold text-slate-500">{history.data.note}</p>}
            {history.data?.source && (
              <p className="mt-2 text-xs text-slate-400">Prices from: {SOURCES[history.data.source] ?? history.data.source}</p>
            )}
          </div>

          {h && (
            <div className="card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="text-lg">Your {s.symbol} shares</h2>
                <button className="btn-danger px-3 py-1.5" onClick={() => setSelling(h)}>Sell</button>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">You have</dt><dd className="font-bold">{sharesWords(h.quantity)}</dd></div>
                <div><dt className="text-slate-500">You paid</dt><dd className="font-bold tabular-nums">{amount(h.cost_basis_points)}</dd></div>
                <div><dt className="text-slate-500">Worth now</dt><dd className="font-bold tabular-nums">{amount(h.market_value_points)}</dd></div>
                <div><dt className="text-slate-500">If you sold now</dt>
                  <dd className={`font-bold ${toneOf(gainDirection(h.unrealized_pnl_points))}`}>{aheadBehind(h.unrealized_pnl_points)}</dd></div>
              </dl>
            </div>
          )}

          {txns.data && txns.data.items.length > 0 && (
            <div className="card">
              <h2 className="mb-3 text-lg">When you bought and sold {s.symbol}</h2>
              <TransactionsTable items={txns.data.items} compact />
            </div>
          )}
        </div>
        <div className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          <TradePanel stock={s} holding={h ?? null} portfolio={portfolio.data} />
        </div>
      </div>
    </div>
  );
}
