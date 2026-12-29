import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult } from "../lib/types";
import { date } from "../lib/format";
import { aheadBehind, amount, gainDirection, parseAmount, sharesWords, toneOf } from "../lib/plain";
import { isUnusualMove } from "../lib/tradingConfig";
import Confetti from "./Confetti";

/** Money amounts are kept to 4 decimal places, the same rule the app uses when it records a sale. */
const to4 = (n: number) => Math.round(n * 1e4) / 1e4;
const floorTo = (n: number, dp: number) => (Math.floor(n * 10 ** dp) / 10 ** dp).toFixed(dp).replace(/\.?0+$/, "");

/** After the sale: a celebration for a profit, a plain summary otherwise. */
function SaleReceipt({ result, holding, onClose }: { result: OrderResult; holding: Holding; onClose: () => void }) {
  const t = result.transaction;
  const sold = Number(t.quantity);
  const got = Number(t.total_points);
  const profit = Number(t.realized_pnl_points ?? 0);
  const after = Number(result.portfolio.available_points);
  const kind = profit > 0 ? "win" : profit < 0 ? "loss" : "even";
  return (
    <div className="space-y-4 text-center">
      {kind === "win" && <Confetti />}
      <div className={`pop-in mx-auto flex h-16 w-16 items-center justify-center rounded-full ${kind === "win" ? "bg-emerald-100 text-emerald-600" : "bg-slate-100 text-slate-500"}`}>
        <svg className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
          {kind === "win" ? <path d="M4 17l6-6 4 4 7-8M15 7h6v6" /> : <path d="M5 12l5 5L20 7" />}
        </svg>
      </div>
      <div>
        <h2 id="sell-title" className="text-2xl">{kind === "win" ? "Well done!" : "Sold"}</h2>
        {kind === "win" && <p className="mt-1 text-lg font-extrabold text-emerald-700">You got back {amount(profit)} more than you paid</p>}
        {kind === "loss" && <p className="mt-1 font-bold text-rose-700">You got back {amount(-profit)} less than you paid</p>}
        {kind === "even" && <p className="mt-1 font-bold text-slate-600">You got back exactly what you paid</p>}
        <p className="mt-1 text-sm text-slate-500">
          You sold {sharesWords(sold)} of {holding.symbol}, at the price from {date(t.data_date)}.
        </p>
      </div>
      <dl className="space-y-1.5 rounded-2xl border border-slate-200 p-3 text-left text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Money you got</dt><dd className="font-extrabold tabular-nums text-emerald-700">{amount(got)}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">Money you had before</dt><dd className="tabular-nums">{amount(after - got)}</dd></div>
        <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="font-bold">Money you have now</dt><dd className="font-extrabold tabular-nums">{amount(after)}</dd></div>
      </dl>
      <button className="btn-primary w-full py-2.5 text-base" onClick={onClose}>Done</button>
    </div>
  );
}

/**
 * Sell part or all of a holding. Shows exactly how much comes back to the
 * balance before confirming, then a receipt (with a celebration for a profit).
 */
export default function SellDialog({ holding, available, flagged, onClose }: { holding: Holding; available: string; flagged?: boolean; onClose: () => void }) {
  const qc = useQueryClient();
  const owned = Number(holding.quantity);
  // Price in INR (U.S. prices converted at the current rate); the native price is shown too.
  const foreign = !!holding.currency && holding.currency !== "INR";
  const fxMissing = foreign && !holding.latest_close_base;
  const price = Number((foreign ? holding.latest_close_base : holding.latest_close) ?? 0);
  const avg = Number(holding.average_cost_points);
  const [confirmed, setConfirmed] = useState(false);
  const [share, setShare] = useState(1); // fraction of the position, 1 = all
  const [custom, setCustom] = useState("");
  const [result, setResult] = useState<OrderResult | null>(null);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    ref.current?.focus();
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  // Either a part of what you own (all, half, a quarter) or a number of rupees you want back.
  // What the app itself says the shares are worth now (kept to 4 decimal places).
  const worth = holding.market_value_points ? Number(holding.market_value_points) : to4(owned * price);
  const all = custom === "" && share === 1;
  const parsedCustom = parseAmount(custom); // "5,000" and "5 000" are both fine
  const unreadable = parsedCustom === null;
  const wanted = Number(parsedCustom ?? "");
  const sellQty = custom !== "" && !unreadable ? (price ? wanted / price : 0) : share === 1 ? owned : Number(floorTo(owned * share, 8));
  const proceeds = custom !== "" ? wanted : to4(sellQty * price);
  const pnl = to4(proceeds - to4(sellQty * avg));
  const unusual = flagged ?? isUnusualMove(holding.change_percent);
  const tooMuch = custom !== "" && wanted > worth;
  const tooManyDecimals = (parsedCustom ?? "").split(".")[1]?.length > 4;
  const invalid = unreadable || tooManyDecimals || !(sellQty > 0) || tooMuch || !price || fxMissing || (unusual && !confirmed);

  const sell = useMutation({
    mutationFn: () =>
      api.sell({
        ...(all ? { sell_all: true } : custom !== "" ? { amount_points: floorTo(wanted, 4) } : { quantity: floorTo(sellQty, 8) }),
        stock_id: holding.stock_id, confirm_unusual: unusual ? confirmed : undefined,
      }),
    onSuccess: (r) => { setResult(r); qc.invalidateQueries(); },
  });

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-slate-900/50 p-0 sm:items-center sm:p-4" onClick={onClose}>
      <div
        ref={ref}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sell-title"
        className="max-h-[100dvh] w-full max-w-md overflow-y-auto rounded-t-2xl bg-surface p-5 shadow-xl outline-none sm:rounded-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]"
        onClick={(e) => e.stopPropagation()}
      >
        {result ? (
          <SaleReceipt result={result} holding={holding} onClose={onClose} />
        ) : (
          <div className="space-y-4">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2 id="sell-title" className="text-lg font-semibold">Sell {holding.symbol}</h2>
                <p className="max-w-[16rem] truncate text-sm text-slate-500">{holding.company_name}</p>
              </div>
              <button className="rounded-lg p-1.5 text-slate-500 hover:bg-slate-100" onClick={onClose} aria-label="Close">
                <svg className="h-5 w-5" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">You have</div><div className="font-bold">{sharesWords(owned)}</div><div className="text-xs text-slate-500">You paid {amount(holding.cost_basis_points)}</div></div>
              <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">Worth now ({date(holding.price_date)} price)</div><div className="font-bold tabular-nums">{fxMissing ? "—" : amount(worth)}</div>
                <div className={`text-xs font-bold ${toneOf(gainDirection(holding.unrealized_pnl_points))}`}>{fxMissing ? "" : aheadBehind(holding.unrealized_pnl_points, "You are")}</div></div>
            </div>

            <div>
              <div className="label">How much do you want to sell?</div>
              <div className="grid grid-cols-3 gap-1.5">
                {[[1, "All of it"], [0.5, "Half"], [0.25, "A quarter"]].map(([f, label]) => (
                  <button key={label} type="button"
                    className={`rounded-lg border px-2 py-2 text-sm font-medium ${custom === "" && share === f ? "border-rose-500 bg-rose-50 text-rose-700" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}
                    onClick={() => { setShare(f as number); setCustom(""); }}>
                    {label}
                  </button>
                ))}
              </div>
              <label className="mt-3 block text-xs text-slate-500" htmlFor="sell-amt">or type how many rupees you want to get back</label>
              <input id="sell-amt" className="input mt-1 tabular-nums" inputMode="decimal" placeholder={`up to ${amount(worth)}`} value={custom}
                aria-describedby="sell-help" onChange={(e) => setCustom(e.target.value)} />
              <p id="sell-help" className={`mt-1 text-sm ${unreadable || tooMuch || tooManyDecimals ? "text-amber-900" : "text-slate-600"}`} aria-live="polite">
                {unreadable ? "Please type only numbers, like 5000. Commas, spaces and the ₹ sign are fine."
                  : tooManyDecimals ? "Please use at most 4 numbers after the dot, like 5000.50."
                  : tooMuch ? `Your shares are worth ${amount(worth)}. Please type that amount or less, or press "All of it".`
                  : "You can type it with commas or spaces, like 5,000 or 5 000."}
              </p>
            </div>

            <dl className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">You sell</dt><dd>{sellQty > 0 ? (all ? `all ${sharesWords(owned)}` : sharesWords(sellQty)) : "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">You get</dt><dd className="text-base font-semibold tabular-nums text-emerald-700">{proceeds > 0 ? amount(proceeds) : "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Compared with what you paid</dt>
                <dd className={toneOf(gainDirection(pnl))}>{sellQty > 0 ? (pnl === 0 ? "The same" : `${amount(pnl)} ${pnl > 0 ? "more" : "less"}`) : "—"}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="text-slate-500">Money you will have</dt>
                <dd className="tabular-nums">{proceeds > 0 ? amount(Number(available) + proceeds) : "—"}</dd></div>
            </dl>

            {fxMissing && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">You can't sell this right now. We need today's dollar to rupee rate, and we don't have it. Please try again later.</div>}
            {unusual && (
              <label className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <input type="checkbox" className="mt-0.5 h-5 w-5 shrink-0" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>Take care: this price changed by a very big amount on the last trading day. It could be real, or the data could be wrong. Tick this box if you still want to sell.</span>
              </label>
            )}
            {sell.error && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900" role="alert">{(sell.error as Error).message}</div>}
            <button className="btn-danger w-full py-2.5" disabled={invalid || sell.isPending} onClick={() => sell.mutate()}>
              {sell.isPending ? "Selling…" : proceeds > 0 ? `Sell and get ${amount(proceeds)}` : "Sell"}
            </button>
            <p className="text-center text-xs text-slate-500">You sell at the latest price we have. This is practice: no real money.</p>
          </div>
        )}
      </div>
    </div>
  );
}
