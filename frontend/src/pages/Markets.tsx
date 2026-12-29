import { useEffect, useState } from "react";
import { keepPreviousData, useQuery } from "@tanstack/react-query";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { api } from "../lib/api";
import { date, stockPath } from "../lib/format";
import { amount } from "../lib/plain";
import { Change, Empty, ErrorBox, ExchangeBadge, Pagination, Spinner, UnreliableBadge } from "../components/ui";
import { isUnusualMove } from "../lib/tradingConfig";
import { PICKS } from "../lib/picks";

// Each tab filters on the exchange explicitly so the lists never overlap.
const MARKETS = [
  { v: "", label: "All", exchange: undefined },
  { v: "IN", label: "NSE (India)", exchange: "NSE" },
  { v: "US", label: "NASDAQ and NYSE (U.S.)", exchange: undefined },
  { v: "INDEX", label: "Indexes (groups)", exchange: "INDEX" },
];
const SORTS = [
  { v: "symbol", label: "By name (A to Z)" },
  { v: "-change_percent", label: "Went up the most" },
  { v: "change_percent", label: "Went down the most" },
  { v: "-price", label: "Most expensive first" },
  { v: "price", label: "Cheapest first" },
];

export default function Markets() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const market = params.get("market") ?? "";
  const sort = params.get("sort") ?? "symbol";
  const sector = params.get("sector") ?? "";
  const page = Number(params.get("page") ?? 1);
  const [q, setQ] = useState(params.get("q") ?? "");

  const update = (patch: Record<string, string>) => {
    const next = new URLSearchParams(params);
    Object.entries(patch).forEach(([k, v]) => (v ? next.set(k, v) : next.delete(k)));
    if (!("page" in patch)) next.delete("page");
    setParams(next, { replace: true });
  };

  useEffect(() => {
    const t = setTimeout(() => { if ((params.get("q") ?? "") !== q) update({ q }); }, 250);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q]);

  const sectors = useQuery({ queryKey: ["sectors"], queryFn: api.sectors, staleTime: Infinity });
  const { data, isLoading, error, isFetching } = useQuery({
    queryKey: ["stocks", market, sort, sector, params.get("q"), page],
    queryFn: () => api.stocks({
      q: params.get("q") ?? undefined,
      market: market === "US" ? "US" : undefined,
      exchange: MARKETS.find((m) => m.v === market)?.exchange,
      sort, sector, page, page_size: 25,
    }),
    placeholderData: keepPreviousData,
  });

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl">Find shares</h1>
        <p className="text-slate-600">Companies on the NSE (India) and on NASDAQ and NYSE (U.S.), and indexes (groups of big companies). Tap one to see more.</p>
      </div>

      {!params.get("q") && !market && page === 1 && (
        <div className="card extra">
          <h2 className="mb-3 text-lg">Companies you might know</h2>
          <div className="flex gap-2 overflow-x-auto pb-1 sm:flex-wrap">
            {PICKS.map((p) => (
              <Link key={p.symbol} to={stockPath(p.exchange, p.symbol)}
                className="flex shrink-0 items-center gap-2 rounded-2xl border border-slate-200 bg-slate-50 px-3 py-2 hover:border-brand-200 hover:bg-brand-50">
                <span className="leading-tight"><span className="block text-sm font-extrabold">{p.symbol}</span><span className="text-sm text-slate-600">{p.label}</span></span>
              </Link>
            ))}
          </div>
        </div>
      )}

      <div className="card flex flex-col gap-3 lg:flex-row lg:items-center">
        <input className="input lg:max-w-xs" placeholder="Type a company name, for example Apple or Tata" value={q} onChange={(e) => setQ(e.target.value)} aria-label="Search for a company" />
        <div className="flex overflow-x-auto rounded-lg bg-slate-100 p-1 text-sm font-medium">
          {MARKETS.map((m) => (
            <button key={m.v} type="button" aria-pressed={market === m.v} className={`whitespace-nowrap rounded-md px-3 py-1.5 ${market === m.v ? "bg-surface font-bold shadow-sm ring-1 ring-slate-300" : "text-slate-600"}`} onClick={() => update({ market: m.v })}>{m.label}</button>
          ))}
        </div>
        <select className="input lg:w-48" value={sector} onChange={(e) => update({ sector: e.target.value })} aria-label="Type of business">
          <option value="">All types of business</option>
          {sectors.data?.map((s) => <option key={s} value={s}>{s}</option>)}
        </select>
        <select className="input lg:w-48" value={sort} onChange={(e) => update({ sort: e.target.value })} aria-label="Order">
          {SORTS.map((s) => <option key={s.v} value={s.v}>{s.label}</option>)}
        </select>
        {isFetching && !isLoading && <span className="text-sm text-slate-600">Updating…</span>}
      </div>

      <div className="card">
        <p className="mb-3 text-sm text-slate-600">
          Each line is one company. It shows the price of 1 share at the end of the last trading day, and how that price
          moved compared with the day before. The arrow and the words say if it went up, went down, or stayed steady.
        </p>
        {isLoading ? <Spinner /> : error ? <ErrorBox error={error} /> : !data?.items.length ? <Empty>Nothing found. Try another name.</Empty> : (
          <>
            <div className="-mx-4 overflow-x-auto sm:mx-0">
              <table className="min-w-full divide-y divide-slate-100">
                <caption className="sr-only">Companies with the price of 1 share and how it moved on the last trading day.</caption>
                <thead>
                  <tr>
                    <th className="th">Short name</th><th className="th hidden md:table-cell">Company</th><th className="th hidden lg:table-cell">Type of business</th>
                    <th className="th text-right">Price of 1 share</th><th className="th hidden text-right sm:table-cell">Last trading day</th>
                    <th className="th hidden sm:table-cell">Price from</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {data.items.map((s) => (
                    <tr key={s.id} className="cursor-pointer hover:bg-slate-50" onClick={() => navigate(stockPath(s.exchange, s.symbol))}>
                      <td className="td">
                        <div className="flex items-center gap-2 font-medium">{s.symbol}<ExchangeBadge exchange={s.exchange} />{s.source === "demo" && <span className="pill bg-amber-100 text-amber-800" title="Practice prices, not real market data">Practice price</span>}{isUnusualMove(s.quote.change_percent) && <UnreliableBadge />}</div>
                        <div className="max-w-[12rem] truncate text-sm text-slate-600 md:hidden">{s.company_name}</div>
                      </td>
                      <td className="td hidden max-w-xs truncate md:table-cell">{s.company_name}</td>
                      <td className="td hidden text-slate-500 lg:table-cell">{s.sector ?? "—"}</td>
                      <td className="td text-right tabular-nums">
                        {amount(s.quote.latest_close, s.currency)}
                        <div className="sm:hidden"><Change pct={s.quote.change_percent} className="text-sm" /></div>
                      </td>
                      <td className="td hidden text-right sm:table-cell"><Change pct={s.quote.change_percent} /></td>
                      <td className="td hidden text-slate-500 sm:table-cell">{date(s.quote.snapshot_date)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="mt-2 flex items-center justify-between text-sm text-slate-500">
              <span>{data.total.toLocaleString("en-US")} found</span>
              <Pagination page={data.page} pages={data.pages} onChange={(p) => update({ page: String(p) })} />
            </div>
          </>
        )}
      </div>
    </div>
  );
}
