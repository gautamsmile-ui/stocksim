import { Link } from "react-router-dom";
import type { Transaction } from "../lib/types";
import { date, dateTime, inr, money, qty, signedInr, stockPath, tone } from "../lib/format";
import { Empty } from "./ui";

export default function TransactionsTable({ items, compact = false }: { items: Transaction[]; compact?: boolean }) {
  if (!items.length) return <Empty>No trades yet.</Empty>;
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="min-w-full divide-y divide-slate-100">
        <thead>
          <tr>
            <th className="th">Date</th><th className="th">Stock</th><th className="th">What</th>
            <th className="th text-right">Shares</th><th className="th text-right">Price</th><th className="th text-right">Amount (₹)</th>
            {!compact && <><th className="th text-right">Profit / loss</th><th className="th text-right">Balance after</th><th className="th">Price date</th></>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((t) => (
            <tr key={t.id} className="hover:bg-slate-50">
              <td className="td text-slate-500">{compact ? date(t.executed_at) : dateTime(t.executed_at)}</td>
              <td className="td"><Link to={stockPath(t.exchange, t.symbol)} className="font-medium text-brand-700 hover:underline">{t.symbol}</Link></td>
              <td className="td"><span className={`pill ${t.transaction_type === "BUY" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{t.transaction_type === "BUY" ? "Bought" : "Sold"}</span></td>
              <td className="td text-right tabular-nums">{qty(t.quantity)}</td>
              <td className="td text-right tabular-nums">
                {money(t.price_points_per_share, t.currency ?? "INR")}
                {t.fx_rate && <div className="text-xs text-slate-500" title={t.fx_time ? `Rate from ${dateTime(t.fx_time)}` : undefined}>≈ {inr(t.price_base)} at {Number(t.fx_rate)} ₹/{t.currency === "USD" ? "$" : t.currency}</div>}
              </td>
              <td className="td text-right tabular-nums">{inr(t.total_points)}</td>
              {!compact && <>
                <td className={`td text-right tabular-nums ${tone(t.realized_pnl_points)}`}>{t.realized_pnl_points ? signedInr(t.realized_pnl_points) : "—"}</td>
                <td className="td text-right tabular-nums">{inr(t.points_balance_after)}</td>
                <td className="td text-slate-500" title={t.price_time ? `Price set at ${dateTime(t.price_time)}` : undefined}>{t.price_time ? dateTime(t.price_time) : date(t.data_date)}</td>
              </>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
