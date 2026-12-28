const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? NaN : Number(v));

export function points(v: string | number | null | undefined, digits = 2): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  return n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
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

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$" };

/** An amount with its currency: "₹1,000.00", "$138.81", "HKD 26,000.00" (other currencies use the code). */
export function money(v: string | number | null | undefined, currency = "INR", digits = 2): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  const body = Math.abs(n).toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sym = SYMBOLS[currency];
  return `${n < 0 ? "-" : ""}${sym ? sym + body : `${currency} ${body}`}`;
}

export function signedMoney(v: string | number | null | undefined, currency = "INR", digits = 2): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  return `${n > 0 ? "+" : ""}${money(n, currency, digits)}`;
}

/** Balance-currency amount (the balance and all portfolio values are INR). */
export const inr = (v: string | number | null | undefined, digits = 2) => money(v, "INR", digits);
export const signedInr = (v: string | number | null | undefined, digits = 2) => signedMoney(v, "INR", digits);
