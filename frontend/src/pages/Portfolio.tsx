import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { date, inr, money, percent, qty, signedInr, stockPath, tone } from "../lib/format";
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
        <h1 className="text-2xl">My stocks</h1>
        <p className="text-slate-500">Everything you own, valued at the latest daily price. Selling adds the amount back to your balance.</p>
      </div>
      {selling && <SellDialog holding={selling} available={p.available_points} onClose={() => setSelling(null)} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Total value" value={inr(p.total_value_points, 0)} sub={<span className={tone(p.total_return_percent)}>{percent(p.total_return_percent)} since you started</span>} />
        <StatCard label="Balance" value={inr(p.available_points, 0)} />
        <StatCard label="In stocks" value={inr(p.holdings_value_points, 0)} sub={`you paid ${inr(p.invested_points, 0)}`} />
        <StatCard label="Profit if sold today" value={<span className={tone(p.unrealized_pnl_points)}>{signedInr(p.unrealized_pnl_points, 0)}</span>} />
        <StatCard label="Profit from sales" value={<span className={tone(p.realized_pnl_points)}>{signedInr(p.realized_pnl_points, 0)}</span>} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card min-w-0 lg:col-span-2">
          <h2 className="mb-3 text-lg">Your shares</h2>
          {!p.holdings.length ? <Empty>You don't own any shares yet. <Link to="/markets" className="font-bold text-brand-700 hover:underline">Explore stocks</Link> to buy your first one.</Empty> : (
            <div className="-mx-4 overflow-x-auto sm:mx-0">
              <table className="min-w-full divide-y divide-slate-100">
                <thead>
                  <tr>
                    <th className="th">Stock</th><th className="th text-right">Shares</th><th className="th text-right">You paid (each)</th>
                    <th className="th text-right">Price now</th><th className="th text-right">Worth</th><th className="th text-right">Profit</th>
                    <th className="th hidden text-right xl:table-cell">Today</th><th className="th hidden text-right xl:table-cell">Share of all</th>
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
                      <td className="td text-right tabular-nums">{inr(h.average_cost_points)}</td>
                      <td className="td text-right tabular-nums" title={`Close on ${date(h.price_date)}`}>
                        {money(h.latest_close, h.currency)}
                        {h.currency && h.currency !== "INR" && (
                          <div className="text-xs text-slate-500">{h.latest_close_base ? `≈ ${inr(h.latest_close_base)}` : "rate unavailable"}</div>
                        )}
                      </td>
                      <td className="td text-right tabular-nums">{inr(h.market_value_points)}</td>
                      <td className={`td text-right tabular-nums ${tone(h.unrealized_pnl_points)}`}>
                        {signedInr(h.unrealized_pnl_points)}<div className="text-xs">{percent(h.unrealized_pnl_percent)}</div>
                      </td>
                      <td className={`td hidden text-right tabular-nums xl:table-cell ${tone(h.day_change_points)}`}>{signedInr(h.day_change_points)}</td>
                      <td className="td hidden text-right tabular-nums xl:table-cell">{Number(h.allocation_percent).toFixed(1)}%</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <h2 className="mb-3 text-lg">Allocation</h2>
          {alloc.length ? <AllocationChart items={alloc} /> : <Empty>Nothing to show yet.</Empty>}
        </div>
      </div>

      <div className="card">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Everything you bought and sold</h2>
          <select className="input w-36" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} aria-label="Type filter">
            <option value="">Buys and sells</option><option value="BUY">Only buys</option><option value="SELL">Only sells</option>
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
