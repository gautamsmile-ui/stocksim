import { useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import { stockPath } from "../lib/format";
import { aheadBehind, amount, gainDirection, holdingSummary, sharesHint, sharesWords, sinceStart, toneOf } from "../lib/plain";
import { CompareBars, DirIcon, Empty, ErrorBox, ExchangeBadge, Explain, Pagination, Say, Spinner, StatCard } from "../components/ui";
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
        <p className="text-slate-600">Everything you own, and what it is worth at the latest price. When you sell, the money goes back to "Money you can use".</p>
      </div>
      {selling && <SellDialog holding={selling} available={p.available_points} onClose={() => setSelling(null)} />}

      <section aria-labelledby="totals-h" className="space-y-4">
        <h2 id="totals-h" className="text-lg">Your totals</h2>
        <div className="card p-5 sm:p-6">
          <div className="flex items-start justify-between gap-2">
            <h3 className="text-sm font-bold text-slate-600">Everything together (your money and your shares)</h3>
            <Say label="Everything together" text={`Everything together: ${amount(p.total_value_points)}. You started with ${amount(p.starting_points)}. ${sinceStart(p.total_return_points)}.`} />
          </div>
          <div className="mt-1 text-3xl font-extrabold tabular-nums sm:text-4xl">{amount(p.total_value_points)}</div>
          <p className={`mt-1 flex items-center gap-1.5 font-bold ${toneOf(gainDirection(p.total_return_points))}`}>
            <DirIcon d={gainDirection(p.total_return_points)} />{sinceStart(p.total_return_points)}
          </p>
          <p className="mt-1 text-sm text-slate-600">You started with {amount(p.starting_points)} of practice money.</p>
          <div className="mt-4 max-w-md">
            <CompareBars
              rows={[
                { label: "You started with", value: Number(p.starting_points), text: amount(p.starting_points), tone: "bg-slate-400" },
                { label: "You have now", value: Number(p.total_value_points), text: amount(p.total_value_points),
                  tone: gainDirection(p.total_return_points) === "down" ? "bg-rose-600" : gainDirection(p.total_return_points) === "up" ? "bg-emerald-600" : "bg-slate-600" },
              ]}
              caption={gainDirection(p.total_return_points) === "up" ? "The bar for now is longer: you have more than you started with."
                : gainDirection(p.total_return_points) === "down" ? "The bar for now is shorter: you have less than you started with."
                : "The bars are the same length: you have what you started with."}
            />
          </div>
        </div>
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard label="Money you can use" value={amount(p.available_points)}
            hint="Practice money you have not spent yet. You can use it to buy shares."
            speak={`Money you can use: ${amount(p.available_points)}`} />
          <StatCard label="Money in shares" value={amount(p.holdings_value_points)} sub={`You paid ${amount(p.invested_points)}`}
            hint="What all your shares are worth at the latest price."
            speak={`Money in shares: ${amount(p.holdings_value_points)}. You paid ${amount(p.invested_points)}.`} />
          <StatCard label="If you sold your shares now" value={<span className={toneOf(gainDirection(p.unrealized_pnl_points))}>{aheadBehind(p.unrealized_pnl_points)}</span>}
            hint="Ahead means your shares are worth more than you paid. Behind means less."
            speak={`If you sold your shares now: ${aheadBehind(p.unrealized_pnl_points)}`} />
          <StatCard label="Shares you already sold" value={<span className={toneOf(gainDirection(p.realized_pnl_points))}>{aheadBehind(p.realized_pnl_points)}</span>}
            hint="What you got back from sales, compared with what you paid for those shares."
            speak={`Shares you already sold: ${aheadBehind(p.realized_pnl_points)}`} />
        </div>
        <div className="extra grid gap-2 sm:grid-cols-3">
          <Explain term="share" />
          <Explain term="portfolio" />
          <Explain term="profit" />
        </div>
      </section>

      <div className="grid gap-6 lg:grid-cols-3">
        <section className="card min-w-0 p-5 sm:p-6 lg:col-span-2" aria-labelledby="own-h">
          <h2 id="own-h" className="text-lg">What you own</h2>
          {!p.holdings.length ? <Empty>You don't own any shares yet. <Link to="/markets" className="font-bold text-brand-700 hover:underline">Find shares</Link> to buy your first one.</Empty> : (
            <>
              <p className="mb-4 text-sm text-slate-600">One box for each company. Each box says how many shares you have, what you paid, what they are worth now, and whether you are ahead or behind.</p>
              <ul className="space-y-4">
                {p.holdings.map((h) => {
                  const d = gainDirection(h.unrealized_pnl_points);
                  return (
                    <li key={h.stock_id} className="rounded-2xl border border-slate-200 p-4">
                      <div className="flex flex-wrap items-start justify-between gap-2">
                        <div className="min-w-0">
                          <Link to={stockPath(h.exchange, h.symbol)} className="inline-flex items-center gap-2 text-lg font-bold text-brand-700 hover:underline">{h.symbol}<ExchangeBadge exchange={h.exchange} /></Link>
                          <div className="text-sm text-slate-600">{h.company_name}</div>
                        </div>
                        <button className="btn-danger px-4 py-1.5" onClick={() => setSelling(h)} aria-label={`Sell ${h.symbol}`}>Sell</button>
                      </div>
                      <p className={`mt-2 flex items-center gap-1.5 font-bold ${toneOf(d)}`}>
                        <DirIcon d={d} />{holdingSummary(h.unrealized_pnl_percent) || aheadBehind(h.unrealized_pnl_points)}
                      </p>
                      <dl className="mt-3 grid gap-x-6 gap-y-3 sm:grid-cols-2">
                        <div><dt className="text-sm text-slate-600">You have</dt><dd className="font-bold">{sharesWords(h.quantity)}</dd>
                          {sharesHint(h.quantity) && <dd className="text-sm text-slate-600">{sharesHint(h.quantity)}</dd>}</div>
                        <div><dt className="text-sm text-slate-600">You paid</dt><dd className="font-bold tabular-nums">{amount(h.cost_basis_points)}</dd></div>
                        <div><dt className="text-sm text-slate-600">Worth now</dt><dd className="font-bold tabular-nums">{amount(h.market_value_points)}</dd>
                          {h.fx_missing && <dd className="text-sm text-slate-600">Dollar rate missing: shown at what you paid</dd>}</div>
                        <div><dt className="text-sm text-slate-600">Ahead or behind</dt><dd className={`font-bold ${toneOf(d)}`}>{aheadBehind(h.unrealized_pnl_points, "")}</dd></div>
                      </dl>
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </section>
        <section className="card extra p-5 sm:p-6" aria-labelledby="where-h">
          <h2 id="where-h" className="mb-1 text-lg">Where your share money is</h2>
          <p className="mb-3 text-sm text-slate-600">A bigger slice means more of your share money is in that company.</p>
          {alloc.length ? <AllocationChart items={alloc} /> : <Empty>Nothing to show yet.</Empty>}
        </section>
      </div>

      <div className="card extra p-5 sm:p-6">
        <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-lg">Everything you bought and sold</h2>
          <select className="input w-36" value={type} onChange={(e) => { setType(e.target.value); setPage(1); }} aria-label="Show buys, sells or both">
            <option value="">Buys and sells</option><option value="BUY">Only buys</option><option value="SELL">Only sells</option>
          </select>
        </div>
        <p className="mb-3 text-sm text-slate-600">Each line is one time you bought or sold. The newest is first. Slide the table sideways to see more.</p>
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
