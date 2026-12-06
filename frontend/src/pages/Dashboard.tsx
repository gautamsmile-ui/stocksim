import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Stock } from "../lib/types";
import { date, percent, points, signedPoints, stockPath, tone } from "../lib/format";
import { Change, Empty, ErrorBox, ExchangeBadge, Spinner, StatCard } from "../components/ui";
import TransactionsTable from "../components/TransactionsTable";
import { useAuth } from "../lib/auth";
import { Coin } from "../lib/brand";
import { tipOfTheDay } from "../lib/lessons";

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
                  <div className="flex items-center gap-2 font-bold">{s.symbol} <ExchangeBadge exchange={s.exchange} /></div>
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

const STEPS = [
  { n: 1, text: "Learn what a stock is", to: "/learn", cta: "Start a lesson" },
  { n: 2, text: "Find a company you know (try TCS, Apple or Nike)", to: "/markets", cta: "Explore" },
  { n: 3, text: "Buy some shares with your coins", to: "/markets", cta: "Pick a stock" },
  { n: 4, text: "Watch it grow, then sell to collect your profit", to: "/portfolio", cta: "My stocks" },
];

export default function Dashboard() {
  const { user } = useAuth();
  const { data, isLoading, error } = useQuery({ queryKey: ["dashboard"], queryFn: api.dashboard });
  if (isLoading) return <Spinner />;
  if (error) return <ErrorBox error={error} />;
  if (!data) return null;
  const p = data.portfolio;
  const gain = Number(p.total_return_points);
  const plant = gain > 5000 ? "🌳" : gain > 0 ? "🌿" : "🌱";
  const hasHoldings = Number(p.holdings_value_points) > 0;
  const simulated = data.market_status.markets.filter((m) => m.demo_stocks);

  return (
    <div className="space-y-6">
      <div>
        <h1 className="text-2xl sm:text-3xl">Hi {user?.display_name}! 👋</h1>
        <p className="text-slate-500">
          Here's how your money garden is growing. Prices as of{" "}
          {data.market_status.markets.filter((m) => m.market !== "INDEX").map((m) => `${m.market === "IN" ? "India" : "U.S."} ${date(m.latest_trade_date)}`).join(" · ")}
        </p>
      </div>

      <div className="card bg-gradient-to-br from-emerald-50 via-surface to-brand-50">
        <div className="flex flex-wrap items-center gap-4">
          <div className="text-5xl" aria-hidden>{plant}</div>
          <div className="min-w-0 flex-1">
            <div className="text-sm font-bold text-slate-500">All your coins (cash + stocks)</div>
            <div className="flex items-center gap-2 text-3xl font-extrabold tabular-nums sm:text-4xl"><Coin />{points(p.total_value_points, 0)}</div>
            <div className={`font-bold ${tone(gain)}`}>
              {gain === 0 ? `You started with ${points(p.starting_points, 0)} coins.`
                : `${gain > 0 ? "You've grown" : "You're down"} ${signedPoints(p.total_return_points, 0)} coins (${percent(p.total_return_percent)}) since you started`}
            </div>
          </div>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        <StatCard label="Coins to spend" value={points(p.available_points, 0)} sub="ready to invest" />
        <StatCard label="In stocks now" value={points(p.holdings_value_points, 0)} sub={`you paid ${points(p.invested_points, 0)}`} />
        <StatCard label="Profit if you sold today" value={<span className={tone(p.unrealized_pnl_points)}>{signedPoints(p.unrealized_pnl_points, 0)}</span>}
          hint="How much more (or less) your stocks are worth than what you paid" />
        <StatCard label="Profit already collected" value={<span className={tone(p.realized_pnl_points)}>{signedPoints(p.realized_pnl_points, 0)}</span>}
          hint="Profit or loss from stocks you have sold" />
      </div>

      <Link to="/learn" className="card flex items-center gap-3 border-amber-200 bg-amber-50 hover:bg-amber-100">
        <span className="text-2xl" aria-hidden>💡</span>
        <span className="flex-1"><b>Tip of the day:</b> {tipOfTheDay()}</span>
        <span className="hidden text-sm font-bold text-amber-800 sm:inline">More lessons →</span>
      </Link>

      {!hasHoldings && (
        <div className="card">
          <h2 className="mb-3 text-lg">How to play 🎮</h2>
          <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {STEPS.map((s) => (
              <li key={s.n} className="flex flex-col gap-2 rounded-2xl bg-slate-50 p-3">
                <span className="flex h-8 w-8 items-center justify-center rounded-full bg-brand-600 font-extrabold text-white">{s.n}</span>
                <span className="flex-1 font-semibold">{s.text}</span>
                <Link to={s.to} className="text-sm font-bold text-brand-700 hover:underline">{s.cta} →</Link>
              </li>
            ))}
          </ol>
        </div>
      )}

      {simulated.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          A few {simulated.map((m) => (m.market === "IN" ? "Indian stocks" : m.market === "INDEX" ? "indexes" : "U.S. stocks")).join(" and ")} use
          practice prices (marked "Practice price") because real prices weren't available for them.
        </p>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        <Movers title="Biggest climbers today 🚀" items={data.top_gainers} />
        <Movers title="Biggest drops today 🌧️" items={data.top_losers} />
      </div>

      <div className="card">
        <div className="mb-3 flex items-center justify-between">
          <h2 className="text-lg">What you did recently</h2>
          <Link to="/portfolio" className="text-sm font-bold text-brand-700 hover:underline">See all</Link>
        </div>
        <TransactionsTable items={data.recent_transactions} compact />
      </div>
    </div>
  );
}
