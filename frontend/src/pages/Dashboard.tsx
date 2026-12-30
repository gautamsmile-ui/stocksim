import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Stock } from "../lib/types";
import { date, dateTime, stockPath } from "../lib/format";
import { aheadBehind, amount, gainDirection, sinceStart, toneOf } from "../lib/plain";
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
                  <div className="text-sm tabular-nums">{amount(s.quote.latest_close, s.currency)}</div>
                  <Change classic pct={s.quote.change_percent} className="text-xs" />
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
        <h1 className="text-2xl sm:text-3xl">Hello, {user?.display_name}</h1>
        <p className="text-slate-500">
          {data.market_status.markets.filter((m) => m.market !== "INDEX").map((m) => `${m.market === "IN" ? "NSE" : "NASDAQ and NYSE"}: prices from ${date(m.latest_trade_date)}`).join(" · ")}
          {data.market_status.generated_at && ` · checked ${dateTime(data.market_status.generated_at)}`}
        </p>
      </div>

      <div className="card">
        <div className="text-sm font-bold text-slate-500">Everything together (your money and your shares)</div>
        <div className="text-3xl font-extrabold tabular-nums sm:text-4xl">{amount(p.total_value_points)}</div>
        <div className={`font-bold ${toneOf(gainDirection(gain))}`}>
          {Math.abs(gain) < 1 ? `You started with ${amount(p.starting_points)}` : `${sinceStart(p.total_return_points)} with ${amount(p.starting_points)}`}
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard compact label="Money you can use" value={amount(p.available_points)} sub="to buy shares" />
        <StatCard compact label="Money in shares" value={amount(p.holdings_value_points)} sub={`You paid ${amount(p.invested_points)}`} />
        <StatCard compact label="If you sold your shares now" value={<span className={toneOf(gainDirection(p.unrealized_pnl_points))}>{aheadBehind(p.unrealized_pnl_points)}</span>}
          hint="What your shares are worth now, compared with what you paid" />
        <StatCard compact label="Shares you already sold" value={<span className={toneOf(gainDirection(p.realized_pnl_points))}>{aheadBehind(p.realized_pnl_points)}</span>}
          hint="What you got for shares you sold, compared with what you paid" />
      </div>

      {simulated.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          A few {simulated.map((m) => (m.market === "IN" ? "Indian companies" : m.market === "INDEX" ? "indexes" : "U.S. companies")).join(" and ")} use
          made-up practice prices (marked "Practice price") because we could not get real ones.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Movers title="Went up the most on the last trading day" items={data.top_gainers} />
        <Movers title="Went down the most on the last trading day" items={data.top_losers} />
      </div>

      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg">What you did lately</h2>
          <Link to="/portfolio" className="text-sm font-bold text-brand-700 hover:underline">See all</Link>
        </div>
        <TransactionsTable items={data.recent_transactions} compact />
      </div>
    </div>
  );
}
