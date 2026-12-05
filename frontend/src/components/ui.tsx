import type { ReactNode } from "react";
import { percent, signedPoints, tone } from "../lib/format";

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-brand-600" />
      {label}
    </div>
  );
}

export function ErrorBox({ error }: { error: unknown }) {
  const msg = error instanceof Error ? error.message : String(error);
  return <div className="rounded-lg border border-rose-200 bg-rose-50 px-4 py-3 text-sm text-rose-700">{msg}</div>;
}

export function Empty({ children }: { children: ReactNode }) {
  return <div className="py-8 text-center text-sm text-slate-500">{children}</div>;
}

export function StatCard({ label, value, sub, subTone, hint }: { label: string; value: ReactNode; sub?: ReactNode; subTone?: string; hint?: string }) {
  return (
    <div className="card" title={hint}>
      <div className="text-xs font-medium uppercase tracking-wide text-slate-500">{label}</div>
      <div className="mt-1 text-xl font-semibold tabular-nums sm:text-2xl">{value}</div>
      {sub !== undefined && <div className={`mt-0.5 text-sm tabular-nums ${subTone ?? "text-slate-500"}`}>{sub}</div>}
    </div>
  );
}

export function Change({ points, pct, className = "" }: { points?: string | null; pct?: string | null; className?: string }) {
  const ref = pct ?? points;
  return (
    <span className={`tabular-nums ${tone(ref)} ${className}`}>
      {points !== undefined && signedPoints(points)}
      {points !== undefined && pct !== undefined && " "}
      {pct !== undefined && <span>({percent(pct)})</span>}
    </span>
  );
}

export function ExchangeBadge({ exchange }: { exchange: string }) {
  const cls =
    exchange === "NSE" ? "bg-orange-50 text-orange-700"
    : exchange === "NASDAQ" ? "bg-sky-50 text-sky-700"
    : exchange === "INDEX" ? "bg-violet-50 text-violet-700"
    : exchange === "PRIVATE" ? "bg-fuchsia-50 text-fuchsia-700"
    : "bg-indigo-50 text-indigo-700";
  const label = exchange === "INDEX" ? "Index" : exchange === "PRIVATE" ? "Private" : exchange;
  return <span className={`pill ${cls}`}>{label}</span>;
}

export function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-sm">
      <button className="btn-secondary px-3 py-1" disabled={page <= 1} onClick={() => onChange(page - 1)}>Prev</button>
      <span className="text-slate-500">Page {page} of {pages}</span>
      <button className="btn-secondary px-3 py-1" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
    </div>
  );
}

export function SimBadge() {
  return <span className="pill bg-amber-100 text-amber-800">Virtual points · Not real money</span>;
}
