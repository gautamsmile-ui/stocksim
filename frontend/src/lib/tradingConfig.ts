/**
 * Trading rules for the simulator, in one place so they are easy to change.
 */
export const TRADING_RULES = {
  /** Currency of the balance. Prices in other currencies are converted with fx.json. */
  baseCurrency: "INR",
  /** Most of the total portfolio value (balance + stocks) that may sit in one stock, in percent. */
  maxPositionPercent: 25,
  /** A daily move at least this big (in percent, up or down) is labelled "price may be unreliable". */
  unusualMovePercent: 10,
  /** Prices more than this many trading days behind show a warning banner. */
  staleAfterTradingDays: 1,
  /** An exchange rate older than this many days counts as unavailable (trades are blocked). */
  maxFxAgeDays: 5,
} as const;

/** True when the latest daily change is big enough to be flagged. */
export function isUnusualMove(changePercent: string | number | null | undefined): boolean {
  if (changePercent === null || changePercent === undefined || changePercent === "") return false;
  return Math.abs(Number(changePercent)) >= TRADING_RULES.unusualMovePercent;
}

/** Exchange time zone and the minute of day (local) when that day's closing prices are usually published. */
const MARKET_CLOCK: Record<string, { tz: string; close: number; ready: number }> = {
  IN: { tz: "Asia/Kolkata", close: 930, ready: 930 + 150 },
  US: { tz: "America/New_York", close: 960, ready: 960 + 60 },
};
export const marketClock = (market: string) => MARKET_CLOCK[market] ?? null;

function localParts(tz: string, at: Date) {
  const parts = new Intl.DateTimeFormat("en-CA", { timeZone: tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(at);
  const g = (t: string) => parts.find((x) => x.type === t)?.value ?? "00";
  return { day: `${g("year")}-${g("month")}-${g("day")}`, minute: Number(g("hour")) * 60 + Number(g("minute")) };
}

/**
 * How many weekday sessions have finished (and should be published) after `latest`.
 * Exchange holidays are not known here, so a holiday can count as one missed day;
 * the banner only shows when more than `staleAfterTradingDays` are missing.
 */
export function tradingDaysBehind(latest: string | null, market: string, now = new Date()): number {
  const clock = MARKET_CLOCK[market];
  if (!latest || !clock) return 0;
  const { day: today, minute } = localParts(clock.tz, now);
  let n = 0;
  const d = new Date(`${latest}T12:00:00Z`);
  for (;;) {
    d.setUTCDate(d.getUTCDate() + 1);
    const iso = d.toISOString().slice(0, 10);
    if (iso > today || (iso === today && minute < clock.ready)) break;
    const wd = d.getUTCDay();
    if (wd !== 0 && wd !== 6) n++;
  }
  return n;
}

/** UTC time of a market's close on `day` (e.g. 2026-12-24 16:00 New York → 21:00Z). */
export function closeTimeUtc(day: string, tz: string, closeMinute: number): string {
  const guess = Date.UTC(Number(day.slice(0, 4)), Number(day.slice(5, 7)) - 1, Number(day.slice(8, 10)), Math.floor(closeMinute / 60), closeMinute % 60);
  // Offset of the time zone at that moment: local wall time minus UTC.
  const p = localParts(tz, new Date(guess));
  const localAsUtc = Date.UTC(Number(p.day.slice(0, 4)), Number(p.day.slice(5, 7)) - 1, Number(p.day.slice(8, 10)), Math.floor(p.minute / 60), p.minute % 60);
  return new Date(guess - (localAsUtc - guess)).toISOString();
}
