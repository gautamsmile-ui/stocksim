import { Link } from "react-router-dom";
import type { Transaction } from "../lib/types";
import { date, dateTime, stockPath } from "../lib/format";
import { amount, gainDirection, sharesWords, toneOf } from "../lib/plain";
import { Empty } from "./ui";

export default function TransactionsTable({ items, compact = false }: { items: Transaction[]; compact?: boolean }) {
  if (!items.length) return <Empty>You have not bought or sold anything yet.</Empty>;
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="min-w-full divide-y divide-slate-100">
        <caption className="sr-only">Each row is one time you bought or sold, newest first.</caption>
        <thead>
          <tr>
            <th className="th">When</th><th className="th">Company</th><th className="th">What you did</th>
            <th className="th text-right">How much</th><th className="th text-right">Money</th>
            {!compact && <><th className="th text-right">Ahead or behind</th><th className="th text-right">Money left after</th><th className="th">Price used</th></>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((t) => {
            const d = gainDirection(t.realized_pnl_points);
            return (
              <tr key={t.id} className="hover:bg-slate-50">
                <td className="td text-slate-600">{compact ? date(t.executed_at) : dateTime(t.executed_at)}</td>
                <td className="td"><Link to={stockPath(t.exchange, t.symbol)} className="font-medium text-brand-700 hover:underline">{t.symbol}</Link></td>
                <td className="td"><span className={`pill ${t.transaction_type === "BUY" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{t.transaction_type === "BUY" ? "Bought" : "Sold"}</span></td>
                <td className="td text-right">{sharesWords(t.quantity)}</td>
                <td className="td text-right tabular-nums">{t.transaction_type === "BUY" ? "Spent " : "Got "}{amount(t.total_points)}</td>
                {!compact && <>
                  <td className={`td text-right ${toneOf(d)}`}>{t.realized_pnl_points ? (d === "same" ? "The same" : `${amount(t.realized_pnl_points)} ${d === "up" ? "more" : "less"}`) : "—"}</td>
                  <td className="td text-right tabular-nums">{amount(t.points_balance_after)}</td>
                  <td className="td text-slate-600" title={t.price_time ? `Price set at ${dateTime(t.price_time)}` : undefined}>
                    <div className="whitespace-nowrap">1 share = {amount(t.price_points_per_share, t.currency ?? "INR")}</div>
                    {t.fx_rate && <div className="whitespace-nowrap text-xs">{amount(t.price_base)} in rupees, with $1 = {amount(t.fx_rate)}</div>}
                    <div className="whitespace-nowrap text-xs">from {date(t.data_date)}</div>
                  </td>
                </>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}
