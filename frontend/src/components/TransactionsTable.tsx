import { Link } from "react-router-dom";
import type { Transaction } from "../lib/types";
import { date, dateTime, points, qty, signedPoints, stockPath, tone } from "../lib/format";
import { Empty } from "./ui";

export default function TransactionsTable({ items, compact = false }: { items: Transaction[]; compact?: boolean }) {
  if (!items.length) return <Empty>No transactions yet. Head to Markets to make your first simulated investment.</Empty>;
  return (
    <div className="-mx-4 overflow-x-auto sm:mx-0">
      <table className="min-w-full divide-y divide-slate-100">
        <thead>
          <tr>
            <th className="th">Date</th><th className="th">Stock</th><th className="th">Type</th>
            <th className="th text-right">Qty</th><th className="th text-right">Price</th><th className="th text-right">Total</th>
            {!compact && <><th className="th text-right">Realized P/L</th><th className="th text-right">Balance after</th><th className="th">Close date</th></>}
          </tr>
        </thead>
        <tbody className="divide-y divide-slate-100">
          {items.map((t) => (
            <tr key={t.id} className="hover:bg-slate-50">
              <td className="td text-slate-500">{compact ? date(t.executed_at) : dateTime(t.executed_at)}</td>
              <td className="td"><Link to={stockPath(t.exchange, t.symbol)} className="font-medium text-brand-700 hover:underline">{t.symbol}</Link></td>
              <td className="td"><span className={`pill ${t.transaction_type === "BUY" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{t.transaction_type}</span></td>
              <td className="td text-right tabular-nums">{qty(t.quantity)}</td>
              <td className="td text-right tabular-nums">{points(t.price_points_per_share)}</td>
              <td className="td text-right tabular-nums">{points(t.total_points)}</td>
              {!compact && <>
                <td className={`td text-right tabular-nums ${tone(t.realized_pnl_points)}`}>{t.realized_pnl_points ? signedPoints(t.realized_pnl_points) : "—"}</td>
                <td className="td text-right tabular-nums">{points(t.points_balance_after)}</td>
                <td className="td text-slate-500">{date(t.data_date)}</td>
              </>}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}
