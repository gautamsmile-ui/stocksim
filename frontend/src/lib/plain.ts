/**
 * Plain-language numbers for people with dyscalculia.
 *
 * Rules used across the app:
 * - No percentages and no "+" / "-" signs on screen. A change is said in words
 *   ("went up a lot") with an arrow, plus a concrete "₹4 more for every ₹100".
 * - Big changes become "about 3 times as much" or "about half".
 * - Money is rounded to whole rupees (or dollars); small amounts keep 2 decimals.
 * - Share counts are rounded ("about 8 shares") or said as "part of 1 share".
 * The exact numbers are still used for every calculation; only the display changes.
 */

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$" };
const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? NaN : Number(v));

/** "₹2,492", "$142", "₹0.45". Never shows a minus sign: callers say "up"/"down" in words. */
export function amount(v: string | number | null | undefined, currency = "INR"): string {
  const n = Math.abs(num(v));
  if (Number.isNaN(n)) return "—";
  const digits = n >= 100 || n === 0 ? 0 : 2;
  const body = n.toLocaleString("en-US", { minimumFractionDigits: digits, maximumFractionDigits: digits });
  const sym = SYMBOLS[currency];
  return sym ? sym + body : `${body} ${currency}`;
}

export type Direction = "up" | "down" | "same";

export function direction(pct: string | number | null | undefined): Direction {
  const p = num(pct);
  if (Number.isNaN(p) || Math.abs(p) < 0.5) return "same";
  return p > 0 ? "up" : "down";
}

/** "Went up a little", "Went down a lot", "Stayed about the same". */
export function moveWords(pct: string | number | null | undefined, past = true): string {
  const p = num(pct);
  if (Number.isNaN(p)) return "No change yet";
  const a = Math.abs(p);
  if (a < 0.5) return past ? "Stayed about the same" : "About the same";
  const verb = past ? (p > 0 ? "Went up" : "Went down") : (p > 0 ? "Up" : "Down");
  if (p >= 100) return `${verb}: about ${Math.round(1 + p / 100)} times as much`;
  if (p <= -40) return `${verb}: now about ${p <= -85 ? "a tenth" : p <= -65 ? "a quarter" : "half"} of what it was`;
  const size = a < 2 ? "a little" : a < 5 ? "some" : a < 10 ? "a lot" : "a very big amount";
  return `${verb} ${size}`;
}

/** "₹4 more for every ₹100" (or "less than ₹1 more for every ₹100"). Empty for big multiples. */
export function per100(pct: string | number | null | undefined): string {
  const p = num(pct);
  if (Number.isNaN(p) || Math.abs(p) < 0.5 || p >= 100 || p <= -40) return "";
  const r = Math.round(Math.abs(p));
  return `${r < 1 ? "less than ₹1" : `₹${r}`} ${p > 0 ? "more" : "less"} for every ₹100`;
}

/** Both together: "Went up a little · ₹2 more for every ₹100". */
export function changeSentence(pct: string | number | null | undefined, past = true): string {
  const extra = per100(pct);
  return extra ? `${moveWords(pct, past)} · ${extra}` : moveWords(pct, past);
}

export const arrow = (d: Direction) => (d === "up" ? "▲" : d === "down" ? "▼" : "●");
export const toneOf = (d: Direction) =>
  d === "up" ? "text-emerald-700 dark:text-emerald-400" : d === "down" ? "text-rose-700 dark:text-rose-400" : "text-slate-600";

/** "about 8 shares", "1 share", "part of 1 share". */
export function sharesWords(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n) || n <= 0) return "no shares";
  if (n < 1) return "part of 1 share";
  const r = Math.round(n);
  const exact = Math.abs(n - r) < 1e-6;
  return `${exact ? "" : "about "}${r.toLocaleString("en-US")} share${r === 1 ? "" : "s"}`;
}

/** Profit in words: "You are ahead by ₹1,200", "You are behind by ₹300", "You are even". */
export function aheadBehind(v: string | number | null | undefined, who = "You are"): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  const say = (rest: string) => (who ? `${who} ${rest}` : rest.charAt(0).toUpperCase() + rest.slice(1));
  if (Math.abs(n) < 1) return say("even");
  return say(`${n > 0 ? "ahead" : "behind"} by ${amount(n)}`);
}
export const gainDirection = (v: string | number | null | undefined): Direction => {
  const n = num(v);
  return Number.isNaN(n) || Math.abs(n) < 1 ? "same" : n > 0 ? "up" : "down";
};

/** A part of a whole in words: "most of it", "about half", "about a quarter", "a small part". */
export function partWords(pct: string | number | null | undefined): string {
  const p = num(pct);
  if (Number.isNaN(p) || p <= 0) return "none";
  if (p >= 95) return "all of it";
  if (p >= 60) return "most of it";
  if (p >= 45) return "about half";
  if (p >= 30) return "about a third";
  if (p >= 20) return "about a quarter";
  if (p >= 5) return "a small part";
  return "a tiny part";
}

/** An exact share of the whole, for rules: 25 → "a quarter", 50 → "half", otherwise "₹N in every ₹100". */
export function fractionWords(pct: number): string {
  const named: Record<number, string> = { 10: "a tenth", 20: "a fifth", 25: "a quarter", 50: "half", 75: "three quarters" };
  return named[pct] ?? `₹${pct} in every ₹100`;
}

/** "Ahead by ₹1,200 since you started", "Same as when you started". */
export function sinceStart(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n) || Math.abs(n) < 1) return "Same as when you started";
  return `${n > 0 ? "Ahead" : "Behind"} by ${amount(n)} since you started`;
}
