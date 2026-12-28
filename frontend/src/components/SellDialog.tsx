import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult } from "../lib/types";
import { date, inr, money, percent, qty, signedInr, tone } from "../lib/format";
import { isUnusualMove } from "../lib/tradingConfig";
import Confetti from "./Confetti";

const floorTo = (n: number, dp: number) => (Math.floor(n * 10 ** dp) / 10 ** dp).toFixed(dp).replace(/\.?0+$/, "");

/** After the sale: a celebration for a profit, a plain summary otherwise. */
function SaleReceipt({ result, holding, onClose }: { result: OrderResult; holding: Holding; onClose: () => void }) {
  const t = result.transaction;
  const sold = Number(t.quantity);
  const got = Number(t.total_points);
  const profit = Number(t.realized_pnl_points ?? 0);
  const after = Number(result.portfolio.available_points);
  const kind = profit >= 0.005 ? "win" : profit <= -0.005 ? "loss" : "even";
  return (
    <div className="space-y-4 text-center">
      {kind === "win" && <Confetti />}
      <div className={`pop-in mx-auto flex h-16 w-16 items-center justify-center rounded-full ${kind === "win" ? "bg-emerald-100 text-emerald-600" : "bg-slate-100 text-slate-500"}`}>
        <svg className="h-9 w-9" fill="none" stroke="currentColor" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round" viewBox="0 0 24 24" aria-hidden="true">
          {kind === "win" ? <path d="M4 17l6-6 4 4 7-8M15 7h6v6" /> : <path d="M5 12l5 5L20 7" />}
        </svg>
      </div>
      <div>
        <h2 id="sell-title" className="text-2xl">{kind === "win" ? "Congratulations!" : "Sale complete"}</h2>
        {kind === "win" && <p className="mt-1 text-lg font-extrabold text-emerald-600">You made a profit of {inr(profit)}</p>}
        {kind === "loss" && <p className="mt-1 font-bold text-rose-600">Loss on this sale: {inr(-profit)}</p>}
        <p className="mt-1 text-sm text-slate-500">
          Sold {qty(sold)} {holding.symbol} share{sold === 1 ? "" : "s"} at {money(t.price_points_per_share, t.currency ?? "INR")}{t.fx_rate ? ` (≈ ${inr(t.price_base)})` : ""} ({date(t.data_date)} price)
        </p>
      </div>
      <dl className="space-y-1.5 rounded-2xl border border-slate-200 p-3 text-left text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Amount received</dt><dd className="font-extrabold tabular-nums text-emerald-600">+{inr(got)}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">Balance before</dt><dd className="tabular-nums">{inr(after - got)}</dd></div>
        <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="font-bold">Balance now</dt><dd className="font-extrabold tabular-nums">{inr(after)}</dd></div>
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

  const all = custom === "" && share === 1;
  const sellQty = custom !== "" ? Number(custom) : share === 1 ? owned : Number(floorTo(owned * share, 8));
  const proceeds = sellQty * price;
  const clean = (x: number) => (Math.abs(x) < 0.005 ? 0 : x); // hide float noise like "-0.00"
  const pnl = clean(sellQty * (price - avg));
  const unusual = flagged ?? isUnusualMove(holding.change_percent);
  const invalid = !(sellQty > 0) || sellQty > owned + 1e-9 || !price || fxMissing || (unusual && !confirmed);

  const sell = useMutation({
    mutationFn: () =>
      api.sell({ ...(all ? { sell_all: true } : { quantity: floorTo(sellQty, 8) }), stock_id: holding.stock_id, confirm_unusual: unusual ? confirmed : undefined }),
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
        className="w-full max-w-md rounded-t-2xl bg-surface p-5 shadow-xl outline-none sm:rounded-2xl pb-[max(1.25rem,env(safe-area-inset-bottom))]"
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
                <svg className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" viewBox="0 0 24 24"><path d="M6 6l12 12M18 6L6 18" /></svg>
              </button>
            </div>

            <div className="grid grid-cols-2 gap-2 text-sm">
              <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">You own</div><div className="font-bold tabular-nums">{qty(owned)} shares</div><div className="text-xs text-slate-500">paid {inr(avg)} each</div></div>
              <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">Price now ({date(holding.price_date)})</div><div className="font-bold tabular-nums">{money(holding.latest_close, holding.currency ?? "INR")}</div>{foreign && <div className="text-xs text-slate-500">{fxMissing ? "rate unavailable" : `≈ ${inr(price)}`}</div>}<div className={`text-xs font-bold ${tone(price - avg)}`}>{price >= avg ? "▲" : "▼"} {inr(Math.abs(price - avg))} per share</div></div>
            </div>

            <div>
              <div className="label">How many shares do you want to sell?</div>
              <div className="grid grid-cols-4 gap-1.5">
                {[0.25, 0.5, 0.75, 1].map((f) => (
                  <button key={f} type="button"
                    className={`rounded-lg border px-2 py-2 text-sm font-medium ${custom === "" && share === f ? "border-rose-500 bg-rose-50 text-rose-700" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}
                    onClick={() => { setShare(f); setCustom(""); }}>
                    {f === 1 ? "All" : `${f * 100}%`}
                  </button>
                ))}
              </div>
              <label className="mt-3 block text-xs text-slate-500" htmlFor="sell-qty">or enter a number of shares</label>
              <input id="sell-qty" className="input mt-1 tabular-nums" inputMode="decimal" placeholder={`up to ${qty(owned)}`} value={custom}
                onChange={(e) => setCustom(e.target.value.replace(/[^0-9.]/g, ""))} />
              {sellQty > owned + 1e-9 && <p className="mt-1 text-sm text-rose-600">You only own {qty(owned)}.</p>}
            </div>

            <dl className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Selling</dt><dd className="tabular-nums">{sellQty > 0 ? qty(sellQty) : "—"} shares</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">You receive</dt><dd className="text-base font-semibold tabular-nums text-emerald-600">{proceeds > 0 ? `+${inr(proceeds)}` : "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">{pnl >= 0 ? "Your profit" : "Your loss"}</dt>
                <dd className={`tabular-nums ${tone(pnl)}`}>{sellQty > 0 ? `${signedInr(pnl)} (${percent(avg ? clean(((price - avg) / avg) * 100) : null)})` : "—"}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="text-slate-500">Balance after</dt>
                <dd className="tabular-nums">{proceeds > 0 ? inr(Number(available) + proceeds) : "—"}</dd></div>
            </dl>

            {fxMissing && <div className="rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-800">Selling is paused: the {holding.currency} to ₹ exchange rate isn't available right now. Please try again later.</div>}
            {unusual && (
              <label className="flex items-start gap-2 rounded-lg bg-amber-50 px-3 py-2 text-sm text-amber-900">
                <input type="checkbox" className="mt-0.5" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
                <span>Price may be unreliable: it moved more than usual on the last trading day. I still want to sell at this price.</span>
              </label>
            )}
            {sell.error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{(sell.error as Error).message}</div>}
            <button className="btn-danger w-full py-2.5" disabled={invalid || sell.isPending} onClick={() => sell.mutate()}>
              {sell.isPending ? "Selling…" : proceeds > 0 ? `Sell for ${inr(proceeds)}` : "Sell"}
            </button>
            <p className="text-center text-xs text-slate-500">Sold at the latest daily price. Simulation only, no real money.</p>
          </div>
        )}
      </div>
    </div>
  );
}
