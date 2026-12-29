import { useState, type ReactNode } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult, PortfolioSummary, Stock } from "../lib/types";
import { date } from "../lib/format";
import { aheadBehind, amount as fmtAmount, fractionWords, gainDirection, parseAmount, sharesHint, sharesWords, toneOf } from "../lib/plain";
import { TRADING_RULES, isUnusualMove } from "../lib/tradingConfig";
import { CompareBars, Explain, Say } from "./ui";
import SellDialog from "./SellDialog";

/** The largest amount with at most 4 decimal places that is not more than n (amounts are kept to 4 places). */
const down4 = (n: number) => (Math.floor(Math.round(n * 1e8) / 1e4) / 1e4).toFixed(4).replace(/\.?0+$/, "");

function Fact({ label, value, children, speak }: { label: string; value: ReactNode; children: ReactNode; speak: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 p-4">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-bold text-slate-600">{label}</div>
        <Say text={speak} label={label} />
      </div>
      <div className="mt-1 text-xl font-extrabold tabular-nums">{value}</div>
      <p className="mt-1 text-sm text-slate-600">{children}</p>
    </div>
  );
}

export default function TradePanel({ stock, holding, portfolio }: { stock: Stock; holding: Holding | null; portfolio: PortfolioSummary | undefined }) {
  const [text, setText] = useState("");
  const [bought, setBought] = useState<OrderResult | null>(null);
  // Snapshot of the holding being sold: the dialog must outlive the holding when everything is sold.
  const [selling, setSelling] = useState<Holding | null>(null);
  const [confirmed, setConfirmed] = useState(false); // "price may be unreliable" acknowledged
  const qc = useQueryClient();

  const foreign = stock.currency !== "INR";
  const fxMissing = foreign && stock.fx === null;
  const flagged = isUnusualMove(stock.quote.change_percent);
  const available = Number(portfolio?.available_points ?? 0);
  const parsed = parseAmount(text); // "5,000" and "5 000" are both fine
  const amount = parsed ?? "";

  const buy = useMutation({
    mutationFn: () => api.buy({ stock_id: stock.id, amount_points: amount, confirm_unusual: flagged ? confirmed : undefined }),
    onSuccess: (r) => { setBought(r); setText(""); setConfirmed(false); qc.invalidateQueries(); },
  });

  if (!stock.quote.latest_close) {
    return <div className="card text-sm text-slate-600">You can buy this once it has a price. Please check back after the next trading day.</div>;
  }
  if (!stock.is_active && !holding) {
    return <div className="card text-sm text-slate-600">This one can't be bought right now.</div>;
  }

  // The most this order may be: the money you have, and the per-company limit (in rupees, not a percentage).
  const limit = (Number(portfolio?.total_value_points ?? 0) * TRADING_RULES.maxPositionPercent) / 100;
  const room = Math.max(0, limit - Number(holding?.market_value_points ?? 0));
  const most = Math.min(room, available);
  const limitIsSmaller = room < available;
  const amt = Number(amount);
  const tooManyDecimals = (amount.split(".")[1] ?? "").length > 4;
  const overMoney = amt > available;
  const overLimit = !overMoney && amt > most;
  const buyInvalid = parsed === null || !(amt > 0) || tooManyDecimals || overMoney || overLimit || fxMissing || (flagged && !confirmed);
  const priceText = fmtAmount(stock.quote.latest_close, stock.currency);
  const rupees = foreign && !fxMissing ? fmtAmount(Number(stock.quote.latest_close) * Number(stock.fx!.rate)) : null;

  // Calm help under the box. Says what to do; never asks the user to work anything out.
  let help: ReactNode = <>You can type it with commas or spaces, like 5,000 or 5 000.</>;
  let helpTone = "text-slate-600";
  if (parsed === null) {
    help = <>Please type only numbers, like 5000. Commas, spaces and the ₹ sign are fine.</>; helpTone = "text-amber-900";
  } else if (tooManyDecimals) {
    help = <>Please use at most 4 numbers after the dot, like 5000.50.</>; helpTone = "text-amber-900";
  } else if (overMoney) {
    help = <>That is more than the money you can use ({fmtAmount(available)}). Please type a smaller amount, or press "Use the most I can".</>; helpTone = "text-amber-900";
  } else if (overLimit) {
    help = <>That is more than you can put into {stock.symbol}. The most is {fmtAmount(most)}. Press "Use the most I can" to fill it in for you.</>; helpTone = "text-amber-900";
  }

  return (
    <div className="card space-y-5 p-5 sm:p-6">
      <div>
        <h2 className="text-lg">Buy {stock.symbol}</h2>
        <p className="text-sm text-slate-600">You can buy a whole share or part of one.</p>
      </div>

      <div className="space-y-3">
        <Fact label="Price of 1 share" value={<>{priceText}{rupees && <span className="block text-base font-bold text-slate-600">{rupees} in rupees</span>}</>}
          speak={`Price of 1 share: ${priceText}${rupees ? `, which is ${rupees} in rupees` : ""}`}>
          This is the closing price from {date(stock.quote.snapshot_date)}. You buy at this price.
          {rupees && <> The rupee price uses the dollar to rupee rate: $1 is {fmtAmount(stock.fx!.rate)}.</>}
        </Fact>
        <Fact label="Money you can use" value={fmtAmount(available)} speak={`Money you can use: ${fmtAmount(available)}`}>
          This is the practice money you have not spent yet.
        </Fact>
        <Fact label={`Most you can put in ${stock.symbol}`} value={fmtAmount(most)} speak={`Most you can put in ${stock.symbol}: ${fmtAmount(most)}`}>
          {most <= 0
            ? <>You can't buy more {stock.symbol} right now.</>
            : limitIsSmaller
              ? <>To keep things safe, you can put at most {fractionWords(TRADING_RULES.maxPositionPercent)} of everything you have into one company{holding ? `, and you already have some ${stock.symbol}` : ""}.</>
              : <>This is all the money you can use. It is less than the limit for one company.</>}
        </Fact>
        {most > 0 && (
          <div className="extra">
            <CompareBars
              rows={[
                { label: "Money you can use", value: available, text: fmtAmount(available), tone: "bg-slate-500" },
                { label: `Most you can put in ${stock.symbol}`, value: most, text: fmtAmount(most), tone: "bg-brand-600" },
              ]}
              caption={limitIsSmaller
                ? `The second bar is shorter: you can put only part of your money into ${stock.symbol}.`
                : "The bars are the same length: you can use all of your money here."}
            />
          </div>
        )}
        <Explain term="limit" className="extra" />
      </div>

      {bought ? (
        <div className="space-y-3 rounded-2xl bg-emerald-50 p-4 text-center" role="status">
          <p className="font-extrabold text-emerald-800">You bought {sharesWords(bought.transaction.quantity)} of {stock.symbol}</p>
          {sharesHint(bought.transaction.quantity) && <p className="text-sm text-emerald-800">That is {sharesHint(bought.transaction.quantity)}.</p>}
          <p className="text-sm text-emerald-800">You spent {fmtAmount(bought.transaction.total_points)}. You now have {fmtAmount(bought.portfolio.available_points)} left to use.</p>
          <button className="btn-secondary w-full" onClick={() => setBought(null)}>Buy more</button>
        </div>
      ) : (
        <form onSubmit={(e) => { e.preventDefault(); if (!buyInvalid) buy.mutate(); }} className="border-t border-slate-200 pt-5">
          <label className="label text-base" htmlFor="amt">How many rupees do you want to spend?</label>
          <input id="amt" className="input text-lg tabular-nums" inputMode="decimal" autoComplete="off" placeholder="For example 5,000" value={text}
            aria-describedby="amt-help" onChange={(e) => setText(e.target.value)} />
          <p id="amt-help" className={`mt-2 text-sm ${helpTone}`} aria-live="polite">{help}</p>
          <div className="mt-3 flex flex-wrap gap-2">
            {[1000, 5000, 10000].filter((v) => v <= most).map((v) => (
              <button type="button" key={v} className="btn-secondary px-3 py-1.5" onClick={() => setText(v.toLocaleString("en-US"))}>{fmtAmount(v)}</button>
            ))}
            {most > 0 && <button type="button" className="btn-secondary px-3 py-1.5" onClick={() => setText(down4(most))}>Use the most I can</button>}
          </div>
          {fxMissing && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">You can't buy {stock.symbol} right now. We need today's dollar to rupee rate to know the price in rupees, and we don't have it yet. Please try again later.</p>}
          {flagged && (
            <label className="mt-3 flex items-start gap-2 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900">
              <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
              <span>Take care: the price of {stock.symbol} changed by a very big amount on its last trading day. This could be real, or the data could be wrong. Tick this box if you still want to buy.</span>
            </label>
          )}
          {buy.error && <p className="mt-3 rounded-xl bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">{(buy.error as Error).message}</p>}
          <button className="btn-success mt-4 w-full py-3 text-base" disabled={buyInvalid || buy.isPending}>{buy.isPending ? "Buying…" : `Buy ${stock.symbol}`}</button>
        </form>
      )}

      {holding && (
        <div className="border-t border-slate-200 pt-4">
          <p className="text-sm text-slate-600">You have {sharesWords(holding.quantity)}.</p>
          <p className={`mb-3 text-sm font-bold ${toneOf(gainDirection(holding.unrealized_pnl_points))}`}>{aheadBehind(holding.unrealized_pnl_points)}</p>
          <button className="btn-danger w-full" onClick={() => setSelling(holding)}>Sell {stock.symbol}</button>
        </div>
      )}
      {selling && portfolio && <SellDialog holding={selling} available={portfolio.available_points} flagged={flagged} onClose={() => setSelling(null)} />}
      <p className="text-sm text-slate-600">This is practice: no real money.</p>
    </div>
  );
}
