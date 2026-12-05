const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? NaN : Number(v));

export function points(v: string | number | null | undefined, digits = 2): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  return n.toLocaleString("en-IN", { minimumFractionDigits: digits, maximumFractionDigits: digits });
}

export function signedPoints(v: string | number | null | undefined, digits = 2): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  return `${n > 0 ? "+" : ""}${points(n, digits)}`;
}

export function percent(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  return `${n > 0 ? "+" : ""}${n.toFixed(2)}%`;
}

export function qty(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  return n.toLocaleString("en-US", { maximumFractionDigits: 6 });
}

export function tone(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n) || n === 0) return "text-slate-600";
  return n > 0 ? "text-emerald-600 dark:text-emerald-400" : "text-rose-600 dark:text-rose-400";
}

export function date(v: string | null | undefined): string {
  if (!v) return "—";
  const d = new Date(v.length === 10 ? `${v}T00:00:00` : v);
  return d.toLocaleDateString("en-GB", { day: "2-digit", month: "short", year: "numeric" });
}

export function dateTime(v: string | null | undefined): string {
  if (!v) return "—";
  return new Date(v).toLocaleString("en-GB", { day: "2-digit", month: "short", year: "numeric", hour: "2-digit", minute: "2-digit" });
}

export const stockPath = (exchange: string, symbol: string) => `/stocks/${exchange}/${encodeURIComponent(symbol)}`;
export const currencySymbol = (c: string) => (c === "INR" ? "₹" : c === "USD" ? "$" : c);
