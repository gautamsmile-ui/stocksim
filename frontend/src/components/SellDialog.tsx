import { useEffect, useRef, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { api } from "../lib/api";
import type { Holding, OrderResult } from "../lib/types";
import { date, percent, points, qty, signedPoints, tone } from "../lib/format";

const floorTo = (n: number, dp: number) => (Math.floor(n * 10 ** dp) / 10 ** dp).toFixed(dp).replace(/\.?0+$/, "");

/**
 * Sell part or all of a holding. Shows exactly how many points come back to the
 * balance before confirming, then a receipt with the new balance.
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
          <div className="space-y-4 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-emerald-50 text-emerald-600">
              <svg className="h-6 w-6" fill="none" stroke="currentColor" strokeWidth="2.5" viewBox="0 0 24 24"><path d="M5 13l4 4L19 7" /></svg>
            </div>
            <div>
              <h2 id="sell-title" className="text-lg font-semibold">Sold {qty(result.transaction.quantity)} {holding.symbol}</h2>
              <p className="text-sm text-slate-500">at the {date(result.transaction.data_date)} close of {points(result.transaction.price_points_per_share)}</p>
            </div>
            <dl className="space-y-1.5 rounded-xl bg-slate-50 p-3 text-sm">
              <div className="flex justify-between"><dt className="text-slate-500">Points returned</dt><dd className="font-semibold tabular-nums text-emerald-600">+{points(result.transaction.total_points)}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Profit / loss on this sale</dt><dd className={`tabular-nums ${tone(result.transaction.realized_pnl_points)}`}>{signedPoints(result.transaction.realized_pnl_points)}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="text-slate-500">New available balance</dt><dd className="font-semibold tabular-nums">{points(result.portfolio.available_points)} pts</dd></div>
            </dl>
            <button className="btn-primary w-full" onClick={onClose}>Done</button>
          </div>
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
              <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-xs text-slate-500">You own</div><div className="font-medium tabular-nums">{qty(owned)}</div></div>
              <div className="rounded-lg bg-slate-50 p-2.5"><div className="text-xs text-slate-500">Price ({date(holding.price_date)})</div><div className="font-medium tabular-nums">{points(price)}</div></div>
            </div>

            <div>
              <div className="label">How much to sell?</div>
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
              <div className="flex justify-between"><dt className="text-slate-500">You get back</dt><dd className="text-base font-semibold tabular-nums text-emerald-600">{proceeds > 0 ? `+${points(proceeds)} pts` : "—"}</dd></div>
              <div className="flex justify-between"><dt className="text-slate-500">Profit / loss</dt>
                <dd className={`tabular-nums ${tone(pnl)}`}>{sellQty > 0 ? `${signedPoints(pnl)} (${percent(avg ? clean(((price - avg) / avg) * 100) : null)})` : "—"}</dd></div>
              <div className="flex justify-between border-t border-slate-200 pt-1.5"><dt className="text-slate-500">Balance after sale</dt>
                <dd className="tabular-nums">{proceeds > 0 ? `${points(Number(available) + proceeds)} pts` : "—"}</dd></div>
            </dl>

            {sell.error && <div className="rounded-lg bg-rose-50 px-3 py-2 text-sm text-rose-700">{(sell.error as Error).message}</div>}
            <button className="btn-danger w-full py-2.5" disabled={invalid || sell.isPending} onClick={() => sell.mutate()}>
              {sell.isPending ? "Selling…" : proceeds > 0 ? `Sell for ${points(proceeds)} points` : "Sell"}
            </button>
            <p className="text-center text-xs text-slate-500">Fills at the latest end-of-day close. Virtual points only.</p>
          </div>
        )}
      </div>
    </div>
  );
}
