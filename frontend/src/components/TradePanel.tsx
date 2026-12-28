import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult, PortfolioSummary, Stock } from "../lib/types";
import { date, inr, money, qty, signedInr, tone } from "../lib/format";
import { TRADING_RULES, isUnusualMove } from "../lib/tradingConfig";
import SellDialog from "./SellDialog";

function trimDecimal(n: number, dp: number) {
  // Floor to dp decimals for user-entered amounts (server re-validates exactly).
  const f = Math.floor(n * 10 ** dp) / 10 ** dp;
  return f.toFixed(dp).replace(/\.?0+$/, "");
}

export default function TradePanel({ stock, holding, portfolio }: { stock: Stock; holding: Holding | null; portfolio: PortfolioSummary | undefined }) {
  const [amount, setAmount] = useState("");
  const [bought, setBought] = useState<OrderResult | null>(null);
  // Snapshot of the holding being sold: the dialog must outlive the holding when everything is sold.
  const [selling, setSelling] = useState<Holding | null>(null);
  const [confirmed, setConfirmed] = useState(false); // "price may be unreliable" acknowledged
  const qc = useQueryClient();

  const price = Number(stock.quote.latest_close ?? 0); // in the stock's own currency
  const foreign = stock.currency !== "INR";
  const fxMissing = foreign && stock.fx === null;
  const rate = foreign ? Number(stock.fx?.rate ?? 0) : 1;
  const priceInr = price * rate;
  const flagged = isUnusualMove(stock.quote.change_percent);
  const available = Number(portfolio?.available_points ?? 0);

  const buy = useMutation({
    mutationFn: () => api.buy({ stock_id: stock.id, amount_points: amount, confirm_unusual: flagged ? confirmed : undefined }),
    onSuccess: (r) => { setBought(r); setAmount(""); setConfirmed(false); qc.invalidateQueries(); },
  });

  if (!stock.quote.latest_close) {
    return <div className="card text-sm text-slate-500">You can buy this once it has a price. Check back after the next trading day!</div>;
  }
  if (!stock.is_active && !holding) {
    return <div className="card text-sm text-slate-500">This one can't be bought right now.</div>;
  }

  const amt = Number(amount);
  const estQty = priceInr > 0 && amt > 0 ? amt / priceInr : 0;
  const buyInvalid = !(amt > 0) || amt > available || estQty <= 0 || fxMissing || (flagged && !confirmed);

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="text-lg">Buy {stock.symbol}</h2>
        <p className="text-sm text-slate-500">
          1 share costs <b className="text-slate-700">{money(price, stock.currency)}</b>
          {foreign && !fxMissing && <> (≈ <b className="text-slate-700">{inr(priceInr)}</b> at {Number(stock.fx?.rate)} ₹/{stock.currency === "USD" ? "$" : stock.currency})</>}
          {" "}({date(stock.quote.snapshot_date)} price). You can buy part of a share too.
        </p>
      </div>

      {bought ? (
        <div className="space-y-3 rounded-2xl bg-emerald-50 p-4 text-center">
          <p className="font-extrabold text-emerald-800">Bought {qty(bought.transaction.quantity)} {stock.symbol} share{Number(bought.transaction.quantity) === 1 ? "" : "s"}</p>
          <p className="text-sm text-emerald-800">Spent {inr(bought.transaction.total_points)}. Balance left: {inr(bought.portfolio.available_points)}.</p>
          <button className="btn-secondary w-full" onClick={() => setBought(null)}>Buy more</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); buy.mutate(); }}>
          <label className="label" htmlFor="amt">Amount to invest (₹)</label>
          <input id="amt" className="input tabular-nums text-base" inputMode="decimal" placeholder="e.g. 5000" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[1000, 5000, 10000].map((v) => (
              <button type="button" key={v} className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setAmount(String(Math.min(v, available)))}>{inr(v, 0)}</button>
            ))}
            {[0.25, 0.5, 1].map((f) => (
              <button type="button" key={f} className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setAmount(trimDecimal(available * f, 2))}>{f === 1 ? "All" : `${f * 100}%`}</button>
            ))}
          </div>
          <dl className="mt-4 space-y-1.5 rounded-2xl bg-slate-50 p-3 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Your balance</dt><dd className="tabular-nums">{inr(available)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Shares you'll get</dt><dd className="font-bold tabular-nums">{estQty ? qty(estQty) : "—"}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-slate-500">Limit: up to {TRADING_RULES.maxPositionPercent}% of your portfolio's total value in one stock.</p>
          {amt > available && <p className="mt-2 text-sm text-rose-600">That's more than your balance.</p>}
          {fxMissing && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">Buying {stock.symbol} is paused: the {stock.currency} to ₹ exchange rate isn't available right now, so its price can't be converted. Please try again later.</p>}
          {flagged && (
            <label className="mt-2 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>Price may be unreliable: {stock.symbol} moved {Number(stock.quote.change_percent).toFixed(2)}% on its last trading day. It could be a real move, a split or bad data. I still want to trade it.</span>
            </label>
          )}
          {buy.error && <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{(buy.error as Error).message}</p>}
          <button className="btn-success mt-4 w-full py-2.5 text-base" disabled={buyInvalid || buy.isPending}>{buy.isPending ? "Buying…" : `Buy ${stock.symbol}`}</button>
        </form>
      )}

      {holding && (
        <div className="border-t border-slate-200 pt-4">
          <div className="mb-2 flex items-center justify-between text-sm">
            <span className="text-slate-500">You own {qty(holding.quantity)} shares</span>
            <span className={`font-bold ${tone(holding.unrealized_pnl_points)}`}>{signedInr(holding.unrealized_pnl_points)} so far</span>
          </div>
          <button className="btn-danger w-full" onClick={() => setSelling(holding)}>Sell {stock.symbol}…</button>
        </div>
      )}
      {selling && portfolio && <SellDialog holding={selling} available={portfolio.available_points} flagged={flagged} onClose={() => setSelling(null)} />}
      <p className="text-xs text-slate-500">Orders use the latest daily price. Simulation only, no real money.</p>
    </div>
  );
}
