import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Stock } from "../lib/types";
import { date, percent, points, signedPoints, stockPath, tone } from "../lib/format";
import { Change, Empty, ErrorBox, ExchangeBadge, SimBadge, Spinner, StatCard } from "../components/ui";
import TransactionsTable from "../components/TransactionsTable";
import { useAuth } from "../lib/auth";

function Movers({ title, items }: { title: string; items: Stock[] }) {
  return (
    <div className="card min-w-0">
      <h2 className="mb-3 font-semibold">{title}</h2>
      {!items.length ? <Empty>No data yet.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {items.map((s) => (
            <li key={s.id}>
              <Link to={stockPath(s.exchange, s.symbol)} className="flex items-center gap-3 py-2 hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2 font-medium">{s.symbol} <ExchangeBadge exchange={s.exchange} /></div>
                  <div className="truncate text-xs text-slate-500">{s.company_name}</div>
                </div>
                <div className="text-right">
                  <div className="text-sm tabular-nums">{points(s.quote.latest_close)}</div>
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

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold">Welcome back, {user?.display_name}</h1>
          <p className="text-sm text-slate-500">
            Prices as of {data.market_status.markets.filter((m) => m.market !== "INDEX").map((m) => `${m.market === "IN" ? "NSE" : "U.S."} ${date(m.latest_trade_date)}`).join(" · ")}
          </p>
        </div>
        <SimBadge />
      </div>

      {data.market_status.data_mode === "demo" && (
        <div className="rounded-lg border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          {data.market_status.markets.some((m) => m.demo_stocks !== undefined)
            ? `${data.market_status.markets.filter((m) => m.demo_stocks).map((m) => (m.market === "IN" ? "Some Indian stock" : m.market === "INDEX" ? "international index" : "U.S. stock")).join(" and ")} prices are simulated, not real market data.${data.market_status.markets.find((m) => m.market === "IN" && !m.demo_stocks && m.stocks_with_data) ? " Indian prices are real NSE end-of-day closes." : ""}`
            : "Development mode: prices are synthetic demo data, not real market data."}
        </div>
      )}

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Portfolio value" value={`${points(p.total_value_points)}`} sub="virtual points" />
        <StatCard label="Available points" value={points(p.available_points)} sub="ready to invest" />
        <StatCard label="Total invested" value={points(p.invested_points)} sub={`cost basis · market value ${points(p.holdings_value_points)}`} />
        <StatCard label="Overall return" value={<span className={tone(p.total_return_points)}>{signedPoints(p.total_return_points)}</span>}
          sub={percent(p.total_return_percent)} subTone={tone(p.total_return_percent)} hint="Total value minus starting 100,000 points" />
      </div>
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Daily change" value={<span className={tone(p.day_change_points)}>{signedPoints(p.day_change_points)}</span>}
          sub={percent(p.day_change_percent)} subTone={tone(p.day_change_percent)} hint="Change in holdings value vs. previous close" />
        <StatCard label="Unrealized P/L" value={<span className={tone(p.unrealized_pnl_points)}>{signedPoints(p.unrealized_pnl_points)}</span>} />
        <StatCard label="Realized P/L" value={<span className={tone(p.realized_pnl_points)}>{signedPoints(p.realized_pnl_points)}</span>} />
        <StatCard label="Starting points" value={points(p.starting_points, 0)} sub={`since ${date(p.created_at)}`} />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Movers title="Top gainers" items={data.top_gainers} />
        <Movers title="Top losers" items={data.top_losers} />
      </div>

      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="font-semibold">Recent transactions</h2>
          <Link to="/portfolio" className="text-sm text-brand-700 hover:underline">View all</Link>
        </div>
        <TransactionsTable items={data.recent_transactions} compact />
      </div>
    </div>
  );
}
