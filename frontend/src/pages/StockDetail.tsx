import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { date, dateTime, inr, money, percent, qty, signedInr, tone } from "../lib/format";
import { isUnusualMove } from "../lib/tradingConfig";
import { Change, Empty, ErrorBox, ExchangeBadge, Spinner, UnreliableBadge } from "../components/ui";
import PriceChart from "../components/PriceChart";
import TradePanel from "../components/TradePanel";
import TransactionsTable from "../components/TransactionsTable";
import SellDialog from "../components/SellDialog";
import type { Holding } from "../lib/types";

const RANGES = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "ALL"];
const RANGE_LABEL: Record<string, string> = { ALL: "MAX" };
const SOURCES: Record<string, string> = {
  nse_bhavcopy: "NSE (National Stock Exchange of India) · adjusted for splits and bonuses",
  nse_indices: "NSE index closes",
  yahoo: "Yahoo Finance · adjusted for splits",
  yahoo_intraday: "Yahoo Finance · every 5 minutes",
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

  return (
    <div className="space-y-4">
      <Link to="/markets" className="text-sm font-bold text-brand-700 hover:underline">← Explore</Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl">{s.symbol}</h1>
            <ExchangeBadge exchange={s.exchange} />
            {!s.is_active && <span className="pill bg-slate-200 text-slate-600">Not available</span>}
            {s.source === "demo" && <span className="pill bg-amber-100 text-amber-800">Practice prices</span>}
          </div>
          <p className="font-semibold text-slate-600">{s.company_name}</p>
          {s.exchange === "INDEX" && (
            <p className="mt-1 max-w-xl rounded-xl bg-teal-50 px-3 py-1.5 text-xs text-teal-800">
              This is an index, which tracks a group of companies. One unit costs the index level.
              {s.derived_from && ` This level is estimated from ${s.derived_from} (SENSEX has tracked it at about 3.3×), not BSE's official value.`}
              {s.source === "demo" && " Its level is a practice number, not real market data."}
            </p>
          )}
          <p className="text-xs text-slate-500">
            {s.sector ?? (s.exchange === "INDEX" ? "Index" : "Stock")}{s.isin ? ` · ISIN ${s.isin}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className="text-3xl font-extrabold tabular-nums">{money(s.quote.latest_close, s.currency)}</div>
          <Change points={s.quote.change_points} pct={s.quote.change_percent} currency={s.currency} className="text-sm" />
          <div className="text-xs text-slate-500">Price on {date(s.quote.snapshot_date)} · previous close {money(s.quote.previous_close, s.currency)}</div>
          {s.currency !== "INR" && s.fx !== undefined && (
            <div className="text-xs text-slate-500">
              {s.fx ? `≈ ${inr(Number(s.quote.latest_close) * Number(s.fx.rate))} at ${Number(s.fx.rate)} ₹ per ${s.currency === "USD" ? "$" : s.currency}${s.fx.as_of ? ` (rate of ${dateTime(s.fx.as_of)})` : ""}` : `${s.currency} to ₹ rate unavailable`}
            </div>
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
              <h2 className="text-lg">How the price moved <span className="text-sm font-semibold text-slate-500">({intraday ? `every 5 minutes on ${date(pts[0]?.trade_date.slice(0, 10))}` : range === "1D" ? "last two daily prices" : ["5Y", "ALL"].includes(range) ? "weekly, then daily for the last 2 years" : "daily"})</span></h2>
              <div className="flex overflow-x-auto rounded-lg bg-slate-100 p-1 text-xs font-medium">
                {RANGES.map((r) => (
                  <button key={r} onClick={() => setRange(r)} className={`rounded-md px-2.5 py-1 ${range === r ? "bg-surface shadow-sm" : "text-slate-500"}`}>{RANGE_LABEL[r] ?? r}</button>
                ))}
              </div>
            </div>
            {history.isLoading ? <Spinner /> : history.error ? <ErrorBox error={history.error} /> : pts.length ? <PriceChart data={pts} intraday={intraday} session={history.data?.session} prevClose={prevClose} currency={s.currency} /> : <Empty>No price history yet.</Empty>}
            {pts.length > 0 && (
              <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Highest</dt><dd className="font-bold tabular-nums">{money(rangeHigh, s.currency)}</dd></div>
                <div><dt className="text-slate-500">Lowest</dt><dd className="font-bold tabular-nums">{money(rangeLow, s.currency)}</dd></div>
                <div><dt className="text-slate-500">{range === "1D" ? "Change that day" : "Change in this time"}</dt><dd className={`font-bold tabular-nums ${tone(rangeReturn)}`}>{percent(rangeReturn)}</dd></div>
                <div><dt className="text-slate-500">{intraday ? "Last price at" : range === "ALL" ? "Prices since" : "Shares traded (last day)"}</dt>
                  <dd className="font-bold tabular-nums">{intraday ? last.trade_date.slice(11) : range === "ALL" ? date(pts[0].trade_date) : last.volume.toLocaleString("en-US")}</dd></div>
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
                <button className="btn-danger px-3 py-1.5" onClick={() => setSelling(h)}>Sell…</button>
              </div>
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Shares</dt><dd className="font-bold tabular-nums">{qty(h.quantity)}</dd></div>
                <div><dt className="text-slate-500">You paid (each)</dt><dd className="font-bold tabular-nums">{inr(h.average_cost_points)}</dd></div>
                <div><dt className="text-slate-500">Worth now</dt><dd className="font-bold tabular-nums">{inr(h.market_value_points)}</dd></div>
                <div><dt className="text-slate-500">Profit if you sold</dt>
                  <dd className={`tabular-nums ${tone(h.unrealized_pnl_points)}`}>{signedInr(h.unrealized_pnl_points)} ({percent(h.unrealized_pnl_percent)})</dd></div>
              </dl>
            </div>
          )}

          {txns.data && txns.data.items.length > 0 && (
            <div className="card">
              <h2 className="mb-3 text-lg">Your {s.symbol} buys and sells</h2>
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
