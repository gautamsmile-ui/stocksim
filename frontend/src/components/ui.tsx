import type { ReactNode } from "react";
import { canSpeak, useComfort } from "../lib/comfort";
import { arrow, changeSentence, cueWords, direction, moveWords, speakable, toneOf, type Direction } from "../lib/plain";

export function Spinner({ label = "Loading…" }: { label?: string }) {
  return (
    <div className="flex items-center justify-center gap-2 py-10 text-sm text-slate-500">
      <span className="h-4 w-4 animate-spin rounded-full border-2 border-slate-300 border-t-emerald-500" />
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

/**
 * One key number in its own card: a label, the exact value, and a sentence saying what it means.
 * `speak` is the text for the optional read-aloud button.
 */
export function StatCard({ label, value, sub, subTone, hint, speak, compact = false }: {
  label: string; value: ReactNode; sub?: ReactNode; subTone?: string; hint?: string; speak?: string; compact?: boolean;
}) {
  if (compact) {
    // The original small card (used on the Home page): the hint is a tooltip.
    return (
      <div className="card" title={hint}>
        <div className="text-sm font-bold text-slate-500">{label}</div>
        <div className="mt-1 text-xl font-extrabold tabular-nums sm:text-2xl">{value}</div>
        {sub !== undefined && <div className={`mt-0.5 text-sm tabular-nums ${subTone ?? "text-slate-500"}`}>{sub}</div>}
      </div>
    );
  }
  return (
    <div className="card flex flex-col gap-1.5 p-5 sm:p-6">
      <div className="flex items-start justify-between gap-2">
        <div className="text-sm font-bold text-slate-600">{label}</div>
        {speak && <Say text={speak} label={label} />}
      </div>
      <div className="text-2xl font-extrabold tabular-nums">{value}</div>
      {sub !== undefined && <div className={`text-sm ${subTone ?? "text-slate-600"}`}>{sub}</div>}
      {hint && <p className="text-sm text-slate-600">{hint}</p>}
    </div>
  );
}

/** Arrow icon for a change. The shape differs too (up, down, flat line), so colour is never the only cue. */
export function DirIcon({ d, className = "h-4 w-4" }: { d: Direction; className?: string }) {
  return (
    <svg className={`shrink-0 ${className}`} viewBox="0 0 20 20" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round">
      {d === "up" ? <path d="M10 16V4M4.5 9.5 10 4l5.5 5.5" /> : d === "down" ? <path d="M10 4v12M4.5 10.5 10 16l5.5-5.5" /> : <path d="M4 8h12M4 12h12" />}
    </svg>
  );
}

/**
 * A price change: arrow icon + a short cue ("Small rise", "Big drop", "Steady"). With `long`,
 * adds the fuller sentence: "Went up a little · ₹2 more for every ₹100". No percentages.
 */
export function Change({ pct, long = false, classic = false, className = "" }: { pct?: string | number | null; long?: boolean; classic?: boolean; className?: string }) {
  const d = direction(pct);
  if (classic) {
    // The original wording (used on the Home page): "▲ Up a little".
    return (
      <span className={`${toneOf(d)} ${className}`}>
        <span aria-hidden="true">{arrow(d)} </span>{long ? changeSentence(pct) : moveWords(pct, false)}
      </span>
    );
  }
  return (
    <span className={`inline-flex items-start gap-1 ${toneOf(d)} ${className}`}>
      <DirIcon d={d} className="mt-0.5 h-4 w-4" />
      <span><b>{cueWords(pct)}</b>{long && pct !== null && pct !== undefined && <> · {changeSentence(pct)}</>}</span>
    </span>
  );
}

/** "Read aloud" button. Only shown when the reading comfort setting is on and the device can speak. */
export function Say({ text, label }: { text: string; label?: string }) {
  const { comfort } = useComfort();
  if (!comfort.readAloud || !canSpeak()) return null;
  const speak = () => {
    window.speechSynthesis.cancel();
    const u = new SpeechSynthesisUtterance(speakable(text));
    u.lang = "en-IN";
    u.rate = 0.85;
    window.speechSynthesis.speak(u);
  };
  return (
    <button type="button" onClick={speak} aria-label={`Read aloud: ${label ?? text}`} title="Read aloud"
      className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-slate-300 px-2 py-1 text-xs font-semibold text-slate-700 hover:bg-slate-100">
      <svg className="h-4 w-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M11 5 6 9H3v6h3l5 4V5Z" /><path d="M15.5 8.5a5 5 0 0 1 0 7M18.5 5.5a9 9 0 0 1 0 13" />
      </svg>
      Read
    </button>
  );
}

const TERMS: Record<string, [string, string]> = {
  share: ["What is a share?", "A share is a small piece of a company. If you own a share, you own a tiny part of that company. Here you can also buy part of one share."],
  price: ["What is the price?", "The price is how much one share costs. It changes every day as people buy and sell. We show the price at the end of each trading day."],
  portfolio: ["What does \"My shares\" mean?", "It is everything you own: all your shares together. People also call this a portfolio."],
  profit: ["What are ahead and behind?", "Ahead means your shares are worth more than you paid. That extra is called profit. Behind means they are worth less than you paid. That is called a loss."],
  index: ["What is an index?", "An index is one number that shows how a group of big companies is doing together. It goes up when most of them go up."],
  limit: ["Why is there a limit?", "Putting all your money into one company is risky. If that one company does badly, you lose a lot. So you can only put a part of your money into each company."],
  closing: ["What is the closing price?", "It is the official price at the end of the trading day, set by the stock exchange. It is the price used when you buy or sell here."],
};

/** An optional explainer, closed until opened. One idea each. */
export function Explain({ term, className = "" }: { term: keyof typeof TERMS | string; className?: string }) {
  const t = TERMS[term];
  if (!t) return null;
  return (
    <details className={`group rounded-xl bg-slate-50 px-3 py-2 text-sm ${className}`}>
      <summary className="cursor-pointer font-semibold text-brand-700 marker:text-brand-700">{t[0]}</summary>
      <p className="mt-1.5 text-slate-700">{t[1]}</p>
    </details>
  );
}

/** Two amounts side by side as bars, so "bigger or smaller" can be seen without comparing digits. */
export function CompareBars({ rows, caption }: { rows: { label: string; value: number; text: string; tone?: string }[]; caption: string }) {
  const max = Math.max(...rows.map((r) => Math.abs(r.value)), 0);
  return (
    <figure className="space-y-2">
      {rows.map((r) => (
        <div key={r.label}>
          <div className="flex justify-between gap-2 text-sm"><span className="text-slate-600">{r.label}</span><span className="font-bold tabular-nums">{r.text}</span></div>
          <div className="mt-1 h-3 w-full rounded-full bg-slate-100" aria-hidden="true">
            <div className={`h-3 rounded-full ${r.tone ?? "bg-slate-500"}`} style={{ width: `${max > 0 ? Math.max(2, (Math.abs(r.value) / max) * 100) : 0}%` }} />
          </div>
        </div>
      ))}
      <figcaption className="text-sm text-slate-600">{caption}</figcaption>
    </figure>
  );
}

/** Where a value sits between a lowest and a highest value. */
export function RangeBar({ low, high, value, lowText, highText, caption }: {
  low: number; high: number; value: number; lowText: string; highText: string; caption: string;
}) {
  const pos = high > low ? Math.min(100, Math.max(0, ((value - low) / (high - low)) * 100)) : 50;
  return (
    <figure>
      <div className="relative mt-2 h-3 rounded-full bg-gradient-to-r from-slate-200 to-slate-300" aria-hidden="true">
        <div className="absolute top-1/2 h-5 w-5 -translate-x-1/2 -translate-y-1/2 rounded-full border-4 border-white bg-slate-800 shadow" style={{ left: `${pos}%` }} />
      </div>
      <div className="mt-1.5 flex justify-between text-sm">
        <span><span className="text-slate-600">Lowest </span><b className="tabular-nums">{lowText}</b></span>
        <span><span className="text-slate-600">Highest </span><b className="tabular-nums">{highText}</b></span>
      </div>
      <figcaption className="mt-1 text-sm text-slate-600">{caption}</figcaption>
    </figure>
  );
}

/** Words for where a value sits in a range, from RangeBar's position. */
export function rangeWords(low: number, high: number, value: number): string {
  if (!(high > low)) return "The price did not move in this time.";
  const pos = (value - low) / (high - low);
  if (pos >= 0.9) return "The price now is at or near the highest it was in this time.";
  if (pos <= 0.1) return "The price now is at or near the lowest it was in this time.";
  if (pos >= 0.6) return "The price now is closer to the highest than to the lowest.";
  if (pos <= 0.4) return "The price now is closer to the lowest than to the highest.";
  return "The price now is about halfway between the lowest and the highest.";
}

export function ExchangeBadge({ exchange }: { exchange: string }) {
  const cls =
    exchange === "NSE" ? "bg-orange-50 text-orange-700"
    : exchange === "NASDAQ" ? "bg-sky-50 text-sky-700"
    : exchange === "INDEX" ? "bg-teal-50 text-teal-700"
    : exchange === "PRIVATE" ? "bg-fuchsia-50 text-fuchsia-700"
    : "bg-indigo-50 text-indigo-700";
  const label = exchange === "INDEX" ? "Index" : exchange === "PRIVATE" ? "Private" : exchange; // NSE, NASDAQ, NYSE
  return <span className={`pill ${cls}`}>{label}</span>;
}

export function Pagination({ page, pages, onChange }: { page: number; pages: number; onChange: (p: number) => void }) {
  if (pages <= 1) return null;
  return (
    <div className="mt-3 flex items-center justify-end gap-2 text-sm">
      <button className="btn-secondary px-3 py-1" disabled={page <= 1} onClick={() => onChange(page - 1)}>Back</button>
      <span className="text-slate-500">Page {page} of {pages}</span>
      <button className="btn-secondary px-3 py-1" disabled={page >= pages} onClick={() => onChange(page + 1)}>Next</button>
    </div>
  );
}

export function SimBadge() {
  return <span className="pill bg-amber-100 text-amber-800">Practice only · not real money</span>;
}

/** Shown on stocks whose last daily move is at or above TRADING_RULES.unusualMovePercent. */
export function UnreliableBadge({ className = "" }: { className?: string }) {
  return (
    <span className={`pill bg-amber-100 text-amber-800 ${className}`} title="This price changed by a very big amount in one day. It could be real, or the data could be wrong.">
      Unusual price: take care
    </span>
  );
}
