/**
 * Plain-language numbers for people with dyscalculia.
 *
 * Rules used across the app:
 * - Every real price, quantity and total is shown exactly, never rounded.
 * - No percentages and no "+" / "-" signs on screen. A change is said in words
 *   ("Small rise", "Went down some") with an arrow icon, plus "₹4 more for every ₹100".
 * - Words are added next to the exact numbers, never instead of them.
 */

const SYMBOLS: Record<string, string> = { INR: "₹", USD: "$" };
const num = (v: string | number | null | undefined) => (v === null || v === undefined || v === "" ? NaN : Number(v));

/** The exact decimal digits of a value, without a sign: "13258.2684", "429.00". */
function exactDigits(v: string | number): string | null {
  let s: string;
  if (typeof v === "number") {
    if (!Number.isFinite(v)) return null;
    // Numbers come from multiplying exact decimals in the browser; 8 places removes only
    // floating-point noise such as 13258.268400000001, never a real digit of a price.
    s = Math.abs(v).toFixed(8);
  } else {
    s = v.trim().replace(/^[-+]/, "");
    if (!/^\d*\.?\d*$/.test(s) || s === "" || s === ".") return null;
  }
  let [int, frac = ""] = s.split(".");
  int = int.replace(/^0+(?=\d)/, "") || "0";
  frac = frac.replace(/0+$/, "");
  return frac ? `${int}.${frac}` : int;
}

const group = (int: string) => int.replace(/\B(?=(\d{3})+(?!\d))/g, ",");

/**
 * An exact amount of money: "₹2,470.70", "$141.83", "₹13,258.2684".
 * Always at least 2 decimal places; more only when the value really has them.
 * Never shows a minus sign: callers say "up"/"down" or "ahead"/"behind" in words.
 */
export function amount(v: string | number | null | undefined, currency = "INR"): string {
  if (v === null || v === undefined || v === "") return "—";
  const d = exactDigits(v);
  if (d === null) return "—";
  const [int, frac = ""] = d.split(".");
  const body = `${group(int)}.${frac.padEnd(2, "0")}`;
  const sym = SYMBOLS[currency];
  return sym ? sym + body : `${body} ${currency}`;
}

/** An exact number of shares: "8 shares", "1 share", "0.07542463 of a share". */
export function sharesWords(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n) || n <= 0) return "no shares";
  const d = exactDigits(v as string | number)!;
  const [int, frac] = d.split(".");
  const shown = frac ? `${group(int)}.${frac}` : group(int);
  if (n < 1) return `${shown} of a share`;
  return `${shown} share${n === 1 ? "" : "s"}`;
}

/** A word hint to go next to an exact share count: "less than 1 share", "between 7 and 8 shares". */
export function sharesHint(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n) || n <= 0) return "";
  if (n < 1) return "less than 1 whole share";
  if (Number.isInteger(n)) return "";
  const lo = Math.floor(n);
  return `between ${lo.toLocaleString("en-US")} and ${(lo + 1).toLocaleString("en-US")} shares`;
}

/**
 * Read a typed amount. Spaces, commas and a ₹ or $ sign are fine: "5,000", "5 000", "₹1,00,000.50".
 * Returns the plain number text ("5000", "100000.50"), "" when empty, or null when it can't be read.
 */
export function parseAmount(text: string): string | null {
  const t = text.replace(/[\s,₹$]/g, "").replace(/^rs\.?/i, "");
  if (t === "") return "";
  return /^\d*\.?\d*$/.test(t) && t !== "." ? t : null;
}

export type Direction = "up" | "down" | "same";

export function direction(pct: string | number | null | undefined): Direction {
  const p = num(pct);
  if (Number.isNaN(p) || Math.abs(p) < 0.5) return "same";
  return p > 0 ? "up" : "down";
}

/** A short cue for a change: "Steady", "Small rise", "Big rise", "Very big drop". */
export function cueWords(pct: string | number | null | undefined): string {
  const p = num(pct);
  if (Number.isNaN(p)) return "No change yet";
  const a = Math.abs(p);
  if (a < 0.5) return "Steady";
  const size = a < 3 ? "Small" : a < 10 ? "Big" : "Very big";
  return `${size} ${p > 0 ? "rise" : "drop"}`;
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

const isZero = (n: number) => Math.abs(n) < 0.00005; // below the 4th decimal place the app stores

/** Profit in words with the exact amount: "You are ahead by ₹1,200.50", "You are even". */
export function aheadBehind(v: string | number | null | undefined, who = "You are"): string {
  const n = num(v);
  if (Number.isNaN(n)) return "—";
  const say = (rest: string) => (who ? `${who} ${rest}` : rest.charAt(0).toUpperCase() + rest.slice(1));
  if (isZero(n)) return say("even");
  return say(`${n > 0 ? "ahead" : "behind"} by ${amount(v as string | number)}`);
}
export const gainDirection = (v: string | number | null | undefined): Direction => {
  const n = num(v);
  return Number.isNaN(n) || isZero(n) ? "same" : n > 0 ? "up" : "down";
};

/** A one-line summary for a holding: "You are up a little since you bought". */
export function holdingSummary(pct: string | number | null | undefined): string {
  const p = num(pct);
  if (Number.isNaN(p)) return "";
  const a = Math.abs(p);
  if (a < 0.5) return "About the same as when you bought";
  const size = a < 2 ? "a little" : a < 5 ? "some" : a < 10 ? "a lot" : "a very big amount";
  return `You are ${p > 0 ? "up" : "down"} ${size} since you bought`;
}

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

/** "Ahead by ₹1,200.50 since you started", "Same as when you started". */
export function sinceStart(v: string | number | null | undefined): string {
  const n = num(v);
  if (Number.isNaN(n) || isZero(n)) return "Same as when you started";
  return `${n > 0 ? "Ahead" : "Behind"} by ${amount(v as string | number)} since you started`;
}

/** Text prepared for read-aloud: "₹2,470.70" becomes "2470.70 rupees", arrows are dropped. */
export function speakable(text: string): string {
  return text
    .replace(/₹\s?([\d,]+(?:\.\d+)?)/g, (_, n: string) => `${n.replace(/,/g, "")} rupees`)
    .replace(/\$\s?([\d,]+(?:\.\d+)?)/g, (_, n: string) => `${n.replace(/,/g, "")} dollars`)
    .replace(/[▲▼●·]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}
