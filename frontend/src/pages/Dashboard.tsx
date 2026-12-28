import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Stock } from "../lib/types";
import { date, dateTime, inr, money, percent, signedInr, stockPath, tone } from "../lib/format";
import { isUnusualMove } from "../lib/tradingConfig";
import { Change, Empty, ErrorBox, ExchangeBadge, Spinner, StatCard, UnreliableBadge } from "../components/ui";
import TransactionsTable from "../components/TransactionsTable";
import { useAuth } from "../lib/auth";

function Movers({ title, items }: { title: string; items: Stock[] }) {
  return (
    <div className="card min-w-0">
      <h2 className="mb-3 text-lg">{title}</h2>
      {!items.length ? <Empty>No data yet.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {items.map((s) => (
            <li key={s.id}>
              <Link to={stockPath(s.exchange, s.symbol)} className="flex items-center gap-3 rounded-lg py-2 hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-bold">{s.symbol} <ExchangeBadge exchange={s.exchange} />{isUnusualMove(s.quote.change_percent) && <UnreliableBadge />}</div>
                  <div className="truncate text-xs text-slate-500">{s.company_name}</div>
                </div>
                <div className="text-right">
                  <div className="text-sm tabular-nums">{money(s.quote.latest_close, s.currency)}</div>
                  <Change pct={s.quote.change_percent} className="text-xs" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default function Dashboard() {
  const { user } = useAuth();
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  const p = data.portfolio;
  const gain = Number(p.total_return_points);
  const simulated = data.market_status.markets.filter((m) => m.demo_stocks);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl">Hi, {user?.display_name}</h1>
        <p className="text-slate-500">
          {data.market_status.markets.filter((m) => m.market !== "INDEX").map((m) => `${m.market === "IN" ? "India" : "U.S."}: closing prices of ${date(m.latest_trade_date)}`).join(" · ")}
          {data.market_status.generated_at && ` · last updated ${dateTime(data.market_status.generated_at)}`}
        </p>
      </div>

      <div className="card">
        <div className="text-sm font-bold text-slate-500">Total value (balance + stocks)</div>
        <div className="text-3xl font-extrabold tabular-nums sm:text-4xl">{inr(p.total_value_points, 0)}</div>
        <div className={`font-bold ${tone(gain)}`}>
          {gain === 0 ? `Starting balance: ${inr(p.starting_points, 0)}`
            : `${signedInr(p.total_return_points, 0)} (${percent(p.total_return_percent)}) since you started`}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Balance" value={inr(p.available_points, 0)} sub="available to invest" />
        <StatCard label="In stocks" value={inr(p.holdings_value_points, 0)} sub={`you paid ${inr(p.invested_points, 0)}`} />
        <StatCard label="Profit if sold today" value={<span className={tone(p.unrealized_pnl_points)}>{signedInr(p.unrealized_pnl_points, 0)}</span>}
          hint="Current value of your stocks minus what you paid" />
        <StatCard label="Profit from sales" value={<span className={tone(p.realized_pnl_points)}>{signedInr(p.realized_pnl_points, 0)}</span>}
          hint="Profit or loss from stocks you have sold" />
      </div>

      {simulated.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          A few {simulated.map((m) => (m.market === "IN" ? "Indian stocks" : m.market === "INDEX" ? "indexes" : "U.S. stocks")).join(" and ")} use
          practice prices (marked "Practice price") because real prices weren't available for them.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Movers title="Biggest gainers, last trading day" items={data.top_gainers} />
        <Movers title="Biggest losers, last trading day" items={data.top_losers} />
      </div>

      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg">Recent activity</h2>
          <Link to="/portfolio" className="text-sm font-bold text-brand-700 hover:underline">See all</Link>
        </div>
        <TransactionsTable items={data.recent_transactions} compact />
      </div>
    </div>
  );
}
