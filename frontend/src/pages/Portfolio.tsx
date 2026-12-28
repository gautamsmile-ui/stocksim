import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { stockPath } from "../lib/format";
import { aheadBehind, amount, arrow, gainDirection, sharesWords, sinceStart, toneOf } from "../lib/plain";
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
        <h1 className="text-2xl">My shares</h1>
        <p className="text-slate-500">Everything you own, and what it is worth at the latest price. When you sell, the money goes back to "Money you can use".</p>
      </div>
      {selling && <SellDialog holding={selling} available={p.available_points} onClose={() => setSelling(null)} />}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
        <StatCard label="Everything together" value={amount(p.total_value_points)}
          sub={<span className={toneOf(gainDirection(p.total_return_points))}>{sinceStart(p.total_return_points)}</span>} />
        <StatCard label="Money you can use" value={amount(p.available_points)} />
        <StatCard label="Money in shares" value={amount(p.holdings_value_points)} sub={`You paid ${amount(p.invested_points)}`} />
        <StatCard label="If you sold your shares now" value={<span className={toneOf(gainDirection(p.unrealized_pnl_points))}>{aheadBehind(p.unrealized_pnl_points)}</span>} />
        <StatCard label="Shares you already sold" value={<span className={toneOf(gainDirection(p.realized_pnl_points))}>{aheadBehind(p.realized_pnl_points)}</span>} />
      </div>

      <div className="grid gap-4 lg:grid-cols-3">
        <div className="card min-w-0 lg:col-span-2">
          <h2 className="mb-3 text-lg">What you own</h2>
          {!p.holdings.length ? <Empty>You don't own any shares yet. <Link to="/markets" className="font-bold text-brand-700 hover:underline">Find shares</Link> to buy your first one.</Empty> : (
            <div className="-mx-4 overflow-x-auto sm:mx-0">
              <table className="min-w-full divide-y divide-slate-100">
                <thead>
                  <tr>
                    <th className="th">Company</th><th className="th text-right">You have</th><th className="th text-right">You paid</th>
                    <th className="th text-right">Worth now</th><th className="th text-right">Ahead or behind</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {p.holdings.map((h) => {
                    const d = gainDirection(h.unrealized_pnl_points);
                    return (
                      <tr key={h.stock_id} className="hover:bg-slate-50">
                        <td className="td">
                          <div className="flex items-center gap-2">
                            <Link to={stockPath(h.exchange, h.symbol)} className="flex items-center gap-2 font-medium text-brand-700 hover:underline">{h.symbol}<ExchangeBadge exchange={h.exchange} /></Link>
                            <button className="ml-auto rounded-md border border-rose-200 bg-rose-50 px-2.5 py-0.5 text-xs font-semibold text-rose-700 hover:bg-rose-100"
                              onClick={() => setSelling(h)} aria-label={`Sell ${h.symbol}`}>Sell</button>
                          </div>
                          <div className="max-w-[12rem] truncate text-xs text-slate-500">{h.company_name}</div>
                        </td>
                        <td className="td text-right">{sharesWords(h.quantity)}</td>
                        <td className="td text-right tabular-nums">{amount(h.cost_basis_points)}</td>
                        <td className="td text-right tabular-nums">
                          {amount(h.market_value_points)}
                          {h.fx_missing && <div className="text-xs text-slate-500">Dollar rate missing: shown at what you paid</div>}
                        </td>
                        <td className={`td text-right ${toneOf(d)}`}>
                          <span aria-hidden="true">{arrow(d)} </span>{d === "same" ? "Even" : `${d === "up" ? "Ahead" : "Behind"} by ${amount(h.unrealized_pnl_points)}`}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </div>
        <div className="card">
          <h2 className="mb-3 text-lg">Where your share money is</h2>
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
