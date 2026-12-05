import { useState } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { currencySymbol, date, percent, points, qty, signedPoints, tone } from "../lib/format";
import { Change, Empty, ErrorBox, ExchangeBadge, Spinner } from "../components/ui";
import PriceChart from "../components/PriceChart";
import TradePanel from "../components/TradePanel";
import TransactionsTable from "../components/TransactionsTable";
import SellDialog from "../components/SellDialog";

const RANGES = ["1M", "3M", "6M", "1Y", "3Y", "5Y", "ALL"];

export default function StockDetail() {
  const { exchange = "", symbol = "" } = useParams();
  const [range, setRange] = useState("1Y");
  const [selling, setSelling] = useState(false);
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
  const rangeReturn = pts.length > 1 ? ((Number(last.close) - Number(pts[0].close)) / Number(pts[0].close)) * 100 : null;
  const h = holding.data;

  return (
    <div className="space-y-4">
      <Link to="/markets" className="text-sm text-brand-700 hover:underline">← Markets</Link>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <div className="flex items-center gap-2">
            <h1 className="text-2xl font-semibold">{s.symbol}</h1>
            <ExchangeBadge exchange={s.exchange} />
            {!s.is_active && <span className="pill bg-slate-200 text-slate-600">Inactive</span>}
            {history.data?.source === "demo" && <span className="pill bg-amber-100 text-amber-800">Simulated prices</span>}
          </div>
          <p className="text-slate-600">{s.company_name}</p>
          {s.exchange === "INDEX" && (
            <p className="mt-1 max-w-xl rounded-lg bg-violet-50 px-3 py-1.5 text-xs text-violet-800">
              Market index. You can invest in it like an index fund: one unit costs the index level in points.
              {s.derived_from && ` This level is estimated from ${s.derived_from} (SENSEX has tracked it at about 3.3×), not BSE's official value.`}
              {history.data?.source === "demo" && " Its level is simulated, not real market data."}
            </p>
          )}
          <p className="text-xs text-slate-500">
            {s.exchange === "INDEX" ? `${s.sector ?? "Index"} · Quoted in ${s.currency}` : <>{s.sector ?? "Sector n/a"} · Trades in {s.currency} ({currencySymbol(s.currency)})</>}{s.isin ? ` · ISIN ${s.isin}` : ""}
          </p>
        </div>
        <div className="text-right">
          <div className="text-3xl font-semibold tabular-nums">{points(s.quote.latest_close)} <span className="text-base font-normal text-slate-500">pts</span></div>
          <Change points={s.quote.change_points} pct={s.quote.change_percent} className="text-sm" />
          <div className="text-xs text-slate-500">Close on {date(s.quote.snapshot_date)} · prev. {points(s.quote.previous_close)}</div>
        </div>
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="space-y-4 lg:col-span-2">
          <div className="card">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <h2 className="font-semibold">Price history <span className="text-sm font-normal text-slate-500">({["3Y", "5Y", "ALL"].includes(range) ? "weekly before 2 years, then daily" : "daily close"})</span></h2>
              <div className="flex overflow-x-auto rounded-lg bg-slate-100 p-1 text-xs font-medium">
                {RANGES.map((r) => (
                  <button key={r} onClick={() => setRange(r)} className={`rounded-md px-2.5 py-1 ${range === r ? "bg-surface shadow-sm" : "text-slate-500"}`}>{r}</button>
                ))}
              </div>
            </div>
            {history.isLoading ? <Spinner /> : history.error ? <ErrorBox error={history.error} /> : pts.length ? <PriceChart data={pts} /> : <Empty>No price history yet.</Empty>}
            {pts.length > 0 && (
              <dl className="mt-3 grid grid-cols-2 gap-3 border-t border-slate-100 pt-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">{range} high</dt><dd className="tabular-nums">{points(rangeHigh)}</dd></div>
                <div><dt className="text-slate-500">{range} low</dt><dd className="tabular-nums">{points(rangeLow)}</dd></div>
                <div><dt className="text-slate-500">{range} return</dt><dd className={`tabular-nums ${tone(rangeReturn)}`}>{percent(rangeReturn)}</dd></div>
                <div><dt className="text-slate-500">{range === "ALL" ? "Since" : `Volume (${date(last.trade_date)})`}</dt><dd className="tabular-nums">{range === "ALL" ? date(pts[0].trade_date) : last.volume.toLocaleString("en-IN")}</dd></div>
              </dl>
            )}
            {history.data?.source && (
              <p className="mt-2 text-xs text-slate-400">
                Source: {history.data.source === "nse_bhavcopy" ? "NSE bhavcopy" : history.data.source === "nse_indices" ? "NSE index closes" : history.data.source === "alpha_vantage" ? "Alpha Vantage" : history.data.source === "demo" ? "simulated prices (not real market data)" : history.data.source}
                {history.data.source === "nse_bhavcopy" && " · adjusted for splits, bonuses and demergers"}
              </p>
            )}
          </div>

          {h && (
            <div className="card">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h2 className="font-semibold">Your position</h2>
                <button className="btn-danger px-3 py-1.5" onClick={() => setSelling(true)}>Sell…</button>
              </div>
              {selling && portfolio.data && <SellDialog holding={h} available={portfolio.data.available_points} onClose={() => setSelling(false)} />}
              <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
                <div><dt className="text-slate-500">Quantity</dt><dd className="tabular-nums">{qty(h.quantity)}</dd></div>
                <div><dt className="text-slate-500">Avg. cost</dt><dd className="tabular-nums">{points(h.average_cost_points)}</dd></div>
                <div><dt className="text-slate-500">Market value</dt><dd className="tabular-nums">{points(h.market_value_points)}</dd></div>
                <div><dt className="text-slate-500">Unrealized P/L</dt>
                  <dd className={`tabular-nums ${tone(h.unrealized_pnl_points)}`}>{signedPoints(h.unrealized_pnl_points)} ({percent(h.unrealized_pnl_percent)})</dd></div>
              </dl>
            </div>
          )}

          {txns.data && txns.data.items.length > 0 && (
            <div className="card">
              <h2 className="mb-3 font-semibold">Your {s.symbol} transactions</h2>
              <TransactionsTable items={txns.data.items} compact />
            </div>
          )}
        </div>
        <div className="lg:sticky lg:top-20 lg:self-start">
          <TradePanel stock={s} holding={h ?? null} portfolio={portfolio.data} />
        </div>
      </div>
    </div>
  );
}
