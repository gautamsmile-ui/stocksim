import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, PortfolioSummary, Stock } from "../lib/types";
import { date, points, qty, signedPoints, tone } from "../lib/format";

type Tab = "buy" | "sell";

function trimDecimal(n: number, dp: number) {
  // Floor to dp decimals for user-entered amounts (server re-validates exactly).
  const f = Math.floor(n * 10 ** dp) / 10 ** dp;
  return f.toFixed(dp).replace(/\.?0+$/, "");
}

export default function TradePanel({ stock, holding, portfolio }: { stock: Stock; holding: Holding | null; portfolio: PortfolioSummary | undefined }) {
  const [tab, setTab] = useState<Tab>("buy");
  const [amount, setAmount] = useState("");
  const [sellQty, setSellQty] = useState("");
  const [message, setMessage] = useState<{ kind: "ok" | "err"; text: string } | null>(null);
  const qc = useQueryClient();

  const price = Number(stock.quote.latest_close ?? 0);
  const available = Number(portfolio?.available_points ?? 0);
  const owned = Number(holding?.quantity ?? 0);
  const avgCost = Number(holding?.average_cost_points ?? 0);

  const done = (text: string) => {
    setMessage({ kind: "ok", text });
    setAmount(""); setSellQty("");
    qc.invalidateQueries();
  };
  const fail = (e: Error) => setMessage({ kind: "err", text: e.message });

  const buy = useMutation({
    mutationFn: () => api.buy({ stock_id: stock.id, amount_points: amount }),
    onSuccess: (r) => done(`Bought ${qty(r.transaction.quantity)} ${stock.symbol} for ${points(r.transaction.total_points)} points at the ${date(r.transaction.data_date)} close.`),
    onError: fail,
  });
  const sell = useMutation({
    mutationFn: (all: boolean) => api.sell(all ? { stock_id: stock.id, sell_all: true } : { stock_id: stock.id, quantity: sellQty }),
    onSuccess: (r) => done(`Sold ${qty(r.transaction.quantity)} ${stock.symbol} for ${points(r.transaction.total_points)} points (realized P/L ${signedPoints(r.transaction.realized_pnl_points)}).`),
    onError: fail,
  });

  if (!stock.quote.latest_close) {
    return <div className="card text-sm text-slate-500">Trading opens once an end-of-day price is available for this stock.</div>;
  }
  if (!stock.is_active && !holding) {
    return <div className="card text-sm text-slate-500">This stock is not currently tradable.</div>;
  }

  const amt = Number(amount);
  const estQty = price > 0 && amt > 0 ? amt / price : 0;
  const sq = Number(sellQty);
  const estProceeds = sq > 0 ? sq * price : 0;
  const estPnl = sq > 0 ? sq * (price - avgCost) : 0;
  const buyInvalid = !(amt > 0) || amt > available || estQty <= 0;
  const sellInvalid = !(sq > 0) || sq > owned;

  return (
    <div className="card">
      <div className="mb-4 flex rounded-lg bg-slate-100 p-1 text-sm font-medium">
        <button className={`flex-1 rounded-md py-1.5 ${tab === "buy" ? "bg-surface shadow-sm" : "text-slate-500"}`} onClick={() => { setTab("buy"); setMessage(null); }}>Buy</button>
        <button
          className={`flex-1 rounded-md py-1.5 disabled:opacity-40 ${tab === "sell" ? "bg-surface shadow-sm" : "text-slate-500"}`}
          disabled={!holding}
          title={holding ? "" : "You don't own this stock"}
          onClick={() => { setTab("sell"); setMessage(null); }}
        >Sell</button>
      </div>

      <div className="mb-3 flex justify-between text-sm">
        <span className="text-slate-500">Execution price</span>
        <span className="font-medium tabular-nums">{points(price)} pts</span>
      </div>
      <p className="mb-4 text-xs text-slate-500">
        Simulated orders fill at the latest daily close ({date(stock.quote.snapshot_date)}), not at the time you click.
      </p>

      {tab === "buy" && (
        <form onSubmit={(e) => { e.preventDefault(); setMessage(null); buy.mutate(); }}>
          <label className="label" htmlFor="amt">Investment amount (virtual points)</label>
          <input id="amt" className="input tabular-nums" inputMode="decimal" placeholder="e.g. 10000" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[1000, 5000, 10000].map((v) => (
              <button type="button" key={v} className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setAmount(String(Math.min(v, available)))}>{points(v, 0)}</button>
            ))}
            {[0.25, 0.5, 1].map((f) => (
              <button type="button" key={f} className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setAmount(trimDecimal(available * f, 2))}>{f === 1 ? "Max" : `${f * 100}%`}</button>
            ))}
          </div>
          <dl className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Available</dt><dd className="tabular-nums">{points(available)} pts</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Est. quantity</dt><dd className="tabular-nums">{estQty ? qty(estQty) : "—"}</dd></div>
          </dl>
          {amt > available && <p className="mt-2 text-sm text-rose-600">Amount exceeds your available points.</p>}
          <button className="btn-success mt-4 w-full" disabled={buyInvalid || buy.isPending}>{buy.isPending ? "Placing order…" : `Buy ${stock.symbol}`}</button>
        </form>
      )}

      {tab === "sell" && holding && (
        <form onSubmit={(e) => { e.preventDefault(); setMessage(null); sell.mutate(false); }}>
          <label className="label" htmlFor="sq">Quantity to sell</label>
          <input id="sq" className="input tabular-nums" inputMode="decimal" placeholder={`up to ${qty(owned)}`} value={sellQty}
            onChange={(e) => setSellQty(e.target.value.replace(/[^0-9.]/g, ""))} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[0.25, 0.5, 0.75].map((f) => (
              <button type="button" key={f} className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setSellQty(trimDecimal(owned * f, 8))}>{f * 100}%</button>
            ))}
          </div>
          <dl className="mt-4 space-y-1.5 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">You own</dt><dd className="tabular-nums">{qty(owned)} @ {points(avgCost)} avg</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Est. proceeds</dt><dd className="tabular-nums">{estProceeds ? `${points(estProceeds)} pts` : "—"}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Est. realized P/L</dt><dd className={`tabular-nums ${tone(estPnl)}`}>{sq ? signedPoints(estPnl) : "—"}</dd></div>
          </dl>
          {sq > owned && <p className="mt-2 text-sm text-rose-600">You can't sell more shares than you own.</p>}
          <div className="mt-4 grid grid-cols-2 gap-2">
            <button className="btn-danger" disabled={sellInvalid || sell.isPending}>Sell</button>
            <button type="button" className="btn-secondary" disabled={sell.isPending}
              onClick={() => { if (confirm(`Sell your entire ${stock.symbol} position?`)) { setMessage(null); sell.mutate(true); } }}>Sell all</button>
          </div>
        </form>
      )}

      {message && (
        <div className={`mt-4 rounded-lg px-3 py-2 text-sm ${message.kind === "ok" ? "bg-emerald-50 text-emerald-700" : "bg-rose-50 text-rose-700"}`}>{message.text}</div>
      )}
    </div>
  );
}
