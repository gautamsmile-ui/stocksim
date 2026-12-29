import { useQuery } from "@tanstack/react-query";
import { Link } from "react-router-dom";
import { api } from "../lib/api";
import type { Stock } from "../lib/types";
import { date, dateTime, stockPath } from "../lib/format";
import { aheadBehind, amount, gainDirection, sinceStart, toneOf } from "../lib/plain";
import { isUnusualMove } from "../lib/tradingConfig";
import { Change, CompareBars, DirIcon, Empty, ErrorBox, ExchangeBadge, Explain, Say, Spinner, StatCard, UnreliableBadge } from "../components/ui";
import TransactionsTable from "../components/TransactionsTable";
import { useAuth } from "../lib/auth";

function Movers({ title, note, items }: { title: string; note: string; items: Stock[] }) {
  return (
    <div className="card min-w-0 p-5 sm:p-6">
      <h2 className="text-lg">{title}</h2>
      <p className="mb-3 text-sm text-slate-600">{note}</p>
      {!items.length ? <Empty>No data yet.</Empty> : (
        <ul className="divide-y divide-slate-100">
          {items.map((s) => (
            <li key={s.id}>
              <Link to={stockPath(s.exchange, s.symbol)} className="flex items-center gap-3 rounded-lg py-3 hover:bg-slate-50">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2 font-bold">{s.symbol} <ExchangeBadge exchange={s.exchange} />{isUnusualMove(s.quote.change_percent) && <UnreliableBadge />}</div>
                  <div className="truncate text-sm text-slate-600">{s.company_name}</div>
                </div>
                <div className="text-right">
                  <div className="font-bold tabular-nums">{amount(s.quote.latest_close, s.currency)}</div>
                  <Change pct={s.quote.change_percent} className="text-sm" />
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
        <p className="text-slate-600">
          {data.market_status.markets.filter((m) => m.market !== "INDEX").map((m) => `${m.market === "IN" ? "NSE" : "NASDAQ and NYSE"}: prices from ${date(m.latest_trade_date)}`).join(" · ")}
          {data.market_status.generated_at && ` · checked ${dateTime(data.market_status.generated_at)}`}
        </p>
      </div>

      <section className="card p-5 sm:p-6" aria-labelledby="total-h">
        <div className="flex items-start justify-between gap-2">
          <h2 id="total-h" className="text-sm font-bold text-slate-600">Everything together (your money and your shares)</h2>
          <Say label="Everything together" text={`Everything together: ${amount(p.total_value_points)}. You started with ${amount(p.starting_points)}. ${sinceStart(p.total_return_points)}.`} />
        </div>
        <div className="mt-1 text-3xl font-extrabold tabular-nums sm:text-4xl">{amount(p.total_value_points)}</div>
        <p className={`mt-1 flex items-center gap-1.5 font-bold ${toneOf(gainDirection(gain))}`}>
          <DirIcon d={gainDirection(gain)} />{sinceStart(p.total_return_points)}
        </p>
        <p className="mt-1 text-sm text-slate-600">You started with {amount(p.starting_points)} of practice money.</p>
        <div className="mt-4 max-w-md">
          <CompareBars
            rows={[
              { label: "You started with", value: Number(p.starting_points), text: amount(p.starting_points), tone: "bg-slate-400" },
              { label: "You have now", value: Number(p.total_value_points), text: amount(p.total_value_points), tone: gainDirection(gain) === "down" ? "bg-rose-600" : gainDirection(gain) === "up" ? "bg-emerald-600" : "bg-slate-600" },
            ]}
            caption={gainDirection(gain) === "up" ? "The bar for now is longer: you have more than you started with."
              : gainDirection(gain) === "down" ? "The bar for now is shorter: you have less than you started with."
              : "The bars are the same length: you have what you started with."}
          />
        </div>
      </section>

      <section aria-labelledby="parts-h" className="space-y-4">
        <h2 id="parts-h" className="text-lg">The parts of your total</h2>
        <div className="grid gap-4 sm:grid-cols-2">
          <StatCard label="Money you can use" value={amount(p.available_points)}
            hint="Practice money you have not spent yet. You can use it to buy shares."
            speak={`Money you can use: ${amount(p.available_points)}`} />
          <StatCard label="Money in shares" value={amount(p.holdings_value_points)} sub={`You paid ${amount(p.invested_points)}`}
            hint="What all your shares are worth at the latest price."
            speak={`Money in shares: ${amount(p.holdings_value_points)}. You paid ${amount(p.invested_points)}.`} />
          <div className="extra contents">
            <StatCard label="If you sold your shares now" value={<span className={toneOf(gainDirection(p.unrealized_pnl_points))}>{aheadBehind(p.unrealized_pnl_points)}</span>}
              hint="What your shares are worth now, compared with what you paid."
              speak={`If you sold your shares now: ${aheadBehind(p.unrealized_pnl_points)}`} />
            <StatCard label="Shares you already sold" value={<span className={toneOf(gainDirection(p.realized_pnl_points))}>{aheadBehind(p.realized_pnl_points)}</span>}
              hint="What you got for shares you sold, compared with what you paid."
              speak={`Shares you already sold: ${aheadBehind(p.realized_pnl_points)}`} />
          </div>
        </div>
        <div className="extra grid gap-2 sm:grid-cols-2">
          <Explain term="share" />
          <Explain term="profit" />
        </div>
      </section>

      {simulated.length > 0 && (
        <p className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-2 text-sm text-amber-800">
          A few {simulated.map((m) => (m.market === "IN" ? "Indian companies" : m.market === "INDEX" ? "indexes" : "U.S. companies")).join(" and ")} use
          made-up practice prices (marked "Practice price") because we could not get real ones.
        </p>
      )}

      <div className="extra grid gap-4 md:grid-cols-2">
        <Movers title="Went up the most on the last trading day" note="These companies' prices rose the most compared with the day before." items={data.top_gainers} />
        <Movers title="Went down the most on the last trading day" note="These companies' prices dropped the most compared with the day before." items={data.top_losers} />
      </div>

      <div className="card extra p-5 sm:p-6">
        <div className="mb-1 flex items-center justify-between">
          <h2 className="text-lg">What you did lately</h2>
          <Link to="/portfolio" className="text-sm font-bold text-brand-700 hover:underline">See all</Link>
        </div>
        <p className="mb-3 text-sm text-slate-600">Each line is one time you bought or sold. The newest is first.</p>
        <TransactionsTable items={data.recent_transactions} compact />
      </div>
    </div>
  );
}
