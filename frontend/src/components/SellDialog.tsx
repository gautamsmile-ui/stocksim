import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult } from "../lib/types";
import { date, percent, points, qty, signedPoints, tone } from "../lib/format";
import { Coin } from "../lib/brand";
import Confetti from "./Confetti";

const floorTo = (n: number, dp: number) => (Math.floor(n * 10 ** dp) / 10 ** dp).toFixed(dp).replace(/\.?0+$/, "");

/** After the sale: a celebration for a profit, a gentle explanation for a loss. */
function SaleReceipt({ result, holding, avg, onClose }: { result: OrderResult; holding: Holding; avg: number; onClose: () => void }) {
  const t = result.transaction;
  const sold = Number(t.quantity);
  const price = Number(t.price_points_per_share);
  const got = Number(t.total_points);
  const profit = Number(t.realized_pnl_points ?? 0);
  const after = Number(result.portfolio.available_points);
  const perShare = price - avg;
  const kind = profit >= 0.005 ? "win" : profit <= -0.005 ? "loss" : "even";
  return (
    <div className="space-y-4 text-center">
      {kind === "win" && <Confetti />}
      <div className="pop-in text-6xl" aria-hidden>{kind === "win" ? "🎉" : kind === "loss" ? "🌧️" : "👍"}</div>
      <div>
        <h2 id="sell-title" className="text-2xl">
          {kind === "win" ? "Congratulations!" : kind === "loss" ? "Sold — that's okay!" : "Sold!"}
        </h2>
        {kind === "win" && (
          <p className="mt-1 text-lg font-extrabold text-emerald-600">You made <Coin /> {points(profit)} coins profit!</p>
        )}
        {kind === "loss" && (
          <p className="mt-1 font-bold text-rose-600">This time you lost {points(-profit)} coins.</p>
        )}
      </div>
      <div className="rounded-2xl bg-slate-50 p-4 text-left text-sm">
        <p>
          You sold <b>{qty(sold)} {holding.symbol}</b> share{sold === 1 ? "" : "s"} at <b>{points(price)}</b> each
          (the {date(t.data_date)} price).
        </p>
        {kind !== "even" && (
          <p className="mt-2">
            You had paid <b>{points(avg)}</b> per share, so each share was worth{" "}
            <b className={tone(perShare)}>{points(Math.abs(perShare))} {perShare >= 0 ? "more" : "less"}</b>.{" "}
            {points(Math.abs(perShare))} × {qty(sold)} share{sold === 1 ? "" : "s"} ={" "}
            <b className={tone(profit)}>{signedPoints(profit)} coins</b>.
          </p>
        )}
        {kind === "loss" && <p className="mt-2 text-slate-600">Every investor has days like this. What do you think made the price fall? 🤔</p>}
      </div>
      <dl className="space-y-1.5 rounded-2xl border border-slate-200 p-3 text-sm">
        <div className="flex justify-between"><dt className="text-slate-500">Coins you got back</dt><dd className="font-extrabold tabular-nums text-emerald-600">+{points(got)}</dd></div>
        <div className="flex justify-between"><dt className="text-slate-500">Your coins before</dt><dd className="tabular-nums">{points(after - got)}</dd></div>
        <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="font-bold">Your coins now</dt><dd className="font-extrabold tabular-nums"><Coin /> {points(after)}</dd></div>
      </dl>
      <button className="btn-primary w-full py-2.5 text-base" onClick={onClose}>{kind === "win" ? "Awesome! 🙌" : "Got it"}</button>
    </div>
  );
}

/**
 * Sell part or all of a holding. Shows exactly how many coins come back to the
 * balance before confirming, then a receipt (with a celebration for a profit).
 */
export default function SellDialog({ holding, available, onClose }: { holding: Holding; available: string; onClose: () => void }) {
  const qc = useQueryClient();
  const owned = Number(holding.quantity);
  const price = Number(holding.latest_close ?? 0);
  const avg = Number(holding.average_cost_points);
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
  const invalid = !(sellQty > 0) || sellQty > owned + 1e-9 || !price;

  const sell = useMutation({
    mutationFn: () =>
      api.sell(all ? { stock_id: holding.stock_id, sell_all: true } : { stock_id: holding.stock_id, quantity: floorTo(sellQty, 8) }),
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
          <SaleReceipt result={result} holding={holding} avg={avg} onClose={onClose} />        ) : (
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
              <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">You own</div><div className="font-bold tabular-nums">{qty(owned)} shares</div><div className="text-xs text-slate-500">paid {points(avg)} each</div></div>
              <div className="rounded-xl bg-slate-50 p-2.5"><div className="text-xs text-slate-500">Price now ({date(holding.price_date)})</div><div className="font-bold tabular-nums">{points(price)}</div><div className={`text-xs font-bold ${tone(price - avg)}`}>{price >= avg ? "▲" : "▼"} {points(Math.abs(price - avg))} per share</div></div>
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
              <div className="flex justify-between"><dt className="text-slate-500">Coins you get back</dt><dd className="text-base font-semibold tabular-nums text-emerald-600">{proceeds > 0 ? `+${points(proceeds)}` : "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">{pnl >= 0 ? "Your profit" : "Your loss"}</dt>
                <dd className={`tabular-nums ${tone(pnl)}`}>{sellQty > 0 ? `${signedPoints(pnl)} (${percent(avg ? clean(((price - avg) / avg) * 100) : null)})` : "—"}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="text-slate-500">Your coins after</dt>
                <dd className="tabular-nums">{proceeds > 0 ? points(Number(available) + proceeds) : "—"}</dd></div>
            </dl>

            {sell.error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{(sell.error as Error).message}</div>}
            <button className="btn-danger w-full py-2.5" disabled={invalid || sell.isPending} onClick={() => sell.mutate()}>
              {sell.isPending ? "Selling…" : proceeds > 0 ? `Sell for ${points(proceeds)} coins` : "Sell"}
            </button>
            <p className="text-center text-xs text-slate-500">You sell at the latest daily price. Pretend coins only.</p>
          </div>
        )}
      </div>
    </div>
  );
}
