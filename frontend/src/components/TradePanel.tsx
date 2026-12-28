import { useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult, PortfolioSummary, Stock } from "../lib/types";
import { date } from "../lib/format";
import { aheadBehind, amount as fmtAmount, fractionWords, gainDirection, sharesWords, toneOf } from "../lib/plain";
import { TRADING_RULES, isUnusualMove } from "../lib/tradingConfig";
import SellDialog from "./SellDialog";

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

  // The most this order may be: the money you have, and the per-company limit (in rupees, not a percentage).
  const cap = Math.max(0, (Number(portfolio?.total_value_points ?? 0) * TRADING_RULES.maxPositionPercent) / 100 - Number(holding?.market_value_points ?? 0));
  const most = Math.floor(Math.min(cap, available));
  const amt = Number(amount);
  const estQty = priceInr > 0 && amt > 0 ? amt / priceInr : 0;
  const buyInvalid = !(amt > 0) || amt > available || amt > most || estQty <= 0 || fxMissing || (flagged && !confirmed);

  return (
    <div className="card space-y-4">
      <div>
        <h2 className="text-lg">Buy {stock.symbol}</h2>
        <p className="text-sm text-slate-600">
          1 share costs <b>{fmtAmount(price, stock.currency)}</b>
          {foreign && !fxMissing && <>, which is about <b>{fmtAmount(priceInr)}</b> in rupees</>}.
          {" "}This is the price from {date(stock.quote.snapshot_date)}. You can buy part of a share.
        </p>
      </div>

      {bought ? (
        <div className="space-y-3 rounded-2xl bg-emerald-50 p-4 text-center">
          <p className="font-extrabold text-emerald-800">You bought {sharesWords(bought.transaction.quantity)} of {stock.symbol}</p>
          <p className="text-sm text-emerald-800">You spent {fmtAmount(bought.transaction.total_points)}. You now have {fmtAmount(bought.portfolio.available_points)} left to use.</p>
          <button className="btn-secondary w-full" onClick={() => setBought(null)}>Buy more</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); buy.mutate(); }}>
          <label className="label" htmlFor="amt">How many rupees do you want to spend?</label>
          <input id="amt" className="input tabular-nums text-base" inputMode="decimal" placeholder="For example 5000" value={amount}
            onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ""))} />
          <div className="mt-2 flex flex-wrap gap-1.5">
            {[1000, 5000, 10000].filter((v) => v <= most).map((v) => (
              <button type="button" key={v} className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setAmount(String(v))}>{fmtAmount(v)}</button>
            ))}
            {most > 0 && <button type="button" className="btn-secondary px-2.5 py-1 text-xs" onClick={() => setAmount(String(most))}>The most I can ({fmtAmount(most)})</button>}
          </div>
          <dl className="mt-4 space-y-1.5 rounded-2xl bg-slate-50 p-3 text-sm">
            <div className="flex justify-between"><dt className="text-slate-500">Money you can use</dt><dd className="tabular-nums">{fmtAmount(available)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">Most you can put in {stock.symbol}</dt><dd className="tabular-nums">{fmtAmount(most)}</dd></div>
            <div className="flex justify-between"><dt className="text-slate-500">You would get</dt><dd className="font-bold">{estQty ? sharesWords(estQty) : "—"}</dd></div>
          </dl>
          <p className="mt-2 text-xs text-slate-500">To keep things safe, you can put at most {fractionWords(TRADING_RULES.maxPositionPercent)} of everything you have into one company.</p>
          {amt > available && <p className="mt-2 text-sm text-rose-700">That is more money than you have.</p>}
          {amt <= available && amt > most && most >= 0 && <p className="mt-2 text-sm text-rose-700">That is more than you can put into one company. The most is {fmtAmount(most)}.</p>}
          {fxMissing && <p className="mt-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-800">You can't buy {stock.symbol} right now. We need today's dollar to rupee rate to work out the price in rupees, and we don't have it. Please try again later.</p>}
          {flagged && (
            <label className="mt-2 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>Take care: the price of {stock.symbol} changed by a very big amount on its last trading day. This could be real, or the data could be wrong. Tick this box if you still want to buy.</span>
            </label>
          )}
          {buy.error && <p className="mt-2 rounded-xl bg-rose-50 px-3 py-2 text-sm text-rose-700">{(buy.error as Error).message}</p>}
          <button className="btn-success mt-4 w-full py-2.5 text-base" disabled={buyInvalid || buy.isPending}>{buy.isPending ? "Buying…" : `Buy ${stock.symbol}`}</button>
        </form>
      )}

      {holding && (
        <div className="border-t border-slate-200 pt-4">
          <div className="mb-2 flex items-center justify-between gap-2 text-sm">
            <span className="text-slate-500">You have {sharesWords(holding.quantity)}</span>
            <span className={`font-bold ${toneOf(gainDirection(holding.unrealized_pnl_points))}`}>{aheadBehind(holding.unrealized_pnl_points, "")}</span>
          </div>
          <button className="btn-danger w-full" onClick={() => setSelling(holding)}>Sell {stock.symbol}</button>
        </div>
      )}
      {selling && portfolio && <SellDialog holding={selling} available={portfolio.available_points} flagged={flagged} onClose={() => setSelling(null)} />}
      <p className="text-xs text-slate-500">You buy at the latest price we have. This is practice: no real money.</p>
    </div>
  );
}
