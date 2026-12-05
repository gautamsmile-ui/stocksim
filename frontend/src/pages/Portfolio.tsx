import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { date, percent, points, qty, signedPoints, stockPath, tone } from "../lib/format";
import { Empty, ErrorBox, ExchangeBadge, Pagination, Spinner, StatCard } from "../components/ui";
import AllocationChart from "../components/AllocationChart";
import TransactionsTable from "../components/TransactionsTable";
import SellDialog from "../components/SellDialog";
import type { Holding } from "../lib/types";

export default function Portfolio() {
  const [page, setPage] = useState(1);
  const [type, setType] = useState("");
  const [selling, setSelling] = useState<Holding | null>(null);
  const pf = useQuery({ queryKey: ["portfolio"], queryFn: api.portfolio });
  const txns = useQuery({
    queryKey: ["transactions", page, type],
    queryFn: () => api.transactions({ page, page_size: 20, type: type || undefined }),
    placeholderData: keepPreviousData,
  });

  if (pf.isLoading) return <Spinner />;
  if (pf.error) return <ErrorBox error={pf.error} />;
  const p = pf.data!;
  const alloc = p.holdings.map((h) => ({ name: h.symbol, value: Number(h.market_value_points) }));

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl font-semibold">Portfolio</h1>
        <p className="text-sm text-slate-500">Simulated holdings valued at the latest daily close. Virtual points — not real money. Tap <b>Sell</b> on a holding to turn it back into points.</p>
      </div>
      {selling && <SellDialog holding={selling} available={p.available_points} onClose={() => setSelling(null)} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Total value" value={points(p.total_value_points)} sub={<span className={tone(p.total_return_percent)}>{percent(p.total_return_percent)} overall</span>} />
        <StatCard label="Available points" value={points(p.available_points)} />
        <StatCard label="Current value" value={points(p.holdings_value_points)} sub={`invested ${points(p.invested_points)}`} />
        <StatCard label="Unrealized P/L" value={<span className={tone(p.unrealized_pnl_points)}>{signedPoints(p.unrealized_pnl_points)}</span>} />
        <StatCard label="Realized P/L" value={<span className={tone(p.realized_pnl_points)}>{signedPoints(p.realized_pnl_points)}</span>} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card lg:col-span-2">
          <h2 className="mb-3 font-semibold">Holdings</h2>
          {!p.holdings.length ? <Empty>You have no holdings. <Link to="/markets" className="text-brand-700 hover:underline">Browse markets</Link> to invest.</Empty> : (
            <div className="-mx-4 overflow-x-auto sm:mx-0">
              <table className="min-w-full divide-y divide-slate-100">
                <thead>
                  <tr>
                    <th className="th">Stock</th><th className="th text-right">Qty</th><th className="th text-right">Avg cost</th>
                    <th className="th text-right">Last close</th><th className="th text-right">Value</th><th className="th text-right">Unrealized P/L</th>
                    <th className="th hidden text-right xl:table-cell">Day</th><th className="th hidden text-right xl:table-cell">Alloc.</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.holdings.map((h) => (
                    <tr key={h.stock_id} className="hover:bg-slate-50">
                      <td className="td">
                        <div className="flex items-center gap-2">
                          <Link to={stockPath(h.exchange, h.symbol)} className="flex items-center gap-2 font-medium text-brand-700 hover:underline">{h.symbol}<ExchangeBadge exchange={h.exchange} /></Link>
                          <button className="ml-auto rounded-md border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                            onClick={() => setSelling(h)} aria-label={`Sell ${h.symbol}`}>Sell</button>
                        </div>
                        <div className="max-w-[12rem] truncate text-xs text-slate-500">{h.company_name}</div>
                      </td>
                      <td className="td text-right tabular-nums">{qty(h.quantity)}</td>
                      <td className="td text-right tabular-nums">{points(h.average_cost_points)}</td>
                      <td className="td text-right tabular-nums" title={`Close on ${date(h.price_date)}`}>{points(h.latest_close)}</td>
                      <td className="td text-right tabular-nums">{points(h.market_value_points)}</td>
                      <td className={`td text-right tabular-nums ${tone(h.unrealized_pnl_points)}`}>
                        {signedPoints(h.unrealized_pnl_points)}<div className="text-xs">{percent(h.unrealized_pnl_percent)}</div>
                      </td>
                      <td className={`td hidden text-right tabular-nums xl:table-cell ${tone(h.day_change_points)}`}>{signedPoints(h.day_change_points)}</td>
                      <td className="td hidden text-right tabular-nums xl:table-cell">{Number(h.allocation_percent).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <h2 className="mb-3 font-semibold">Allocation by stock</h2>
          {alloc.length ? <AllocationChart items={alloc} /> : <Empty>Nothing allocated yet.</Empty>}
        </div>
      </div>

      <div className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-semibold">Transaction history</h2>
          <select className="input w-36" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} aria-label="Type filter">
            <option value="">All types</option><option value="BUY">Buys</option><option value="SELL">Sells</option>
          </select>
        </div>
        {txns.isLoading ? <Spinner /> : txns.error ? <ErrorBox error={txns.error} /> : (
          <>
            <TransactionsTable items={txns.data!.items} />
            <Pagination page={txns.data!.page} pages={txns.data!.pages} onChange={setPage} />
          </>
        )}
      </div>
    </div>
  );
}
