/**
 * Serverless implementation of the API for the GitHub Pages edition.
 *
 * - Market data: JSON files published daily by GitHub Actions (public/data/*).
 * - Profiles, portfolios and transactions: stored in this browser (localStorage).
 * - Accounting follows exactly the same rules as the Python backend, using
 *   BigInt fixed-point arithmetic (1 unit = 1e-8) so no floating point is used.
 */
import { ApiError, tokenStore } from "./http";
import type {
  Dashboard, Holding, IngestionRun, MarketStatus, OrderResult, Page, PortfolioDetail, PortfolioSummary,
  PricePoint, Stock, StockHistory, TokenResponse, Transaction, User,
} from "./types";
import { TRADING_RULES, closeTimeUtc, isUnusualMove } from "./tradingConfig";
import { amount as plainAmount, fractionWords } from "./plain";

// ------------------------------------------------------------------ fixed point (scale 1e8)
const S = 100_000_000n;
const STARTING = "100000";

function roundDiv(n: bigint, d: bigint): bigint {
  // Division rounding half away from zero (matches Decimal ROUND_HALF_UP).
  const neg = (n < 0n) !== (d < 0n);
  const an = n < 0n ? -n : n;
  const ad = d < 0n ? -d : d;
  const q = (an * 2n + ad) / (ad * 2n);
  return neg ? -q : q;
}
function parse(v: string | number): bigint {
  const str = String(v).trim();
  if (!/^-?\d+(\.\d+)?$/.test(str)) throw new ApiError(422, `Invalid number: ${str}`);
  const neg = str.startsWith("-");
  const [i, f = ""] = str.replace("-", "").split(".");
  const units = BigInt(i) * S + BigInt((f + "00000000").slice(0, 8));
  return neg ? -units : units;
}
function decimals(v: string): number { return (String(v).split(".")[1] ?? "").length; }
function fmt(u: bigint, dp: number): string {
  const r = roundDiv(u, 10n ** BigInt(8 - dp));
  const neg = r < 0n;
  const a = neg ? -r : r;
  const base = 10n ** BigInt(dp);
  const int = a / base;
  const frac = dp ? "." + (a % base).toString().padStart(dp, "0") : "";
  return `${neg ? "-" : ""}${int}${frac}`;
}
const q4 = (u: bigint) => roundDiv(u, 10_000n) * 10_000n; // round to 1e-4
const mulQ4 = (a: bigint, b: bigint) => roundDiv(a * b, 1_000_000_000_000n) * 10_000n; // exact product → 1e-4
const pct = (num: bigint, den: bigint): string | null => (den === 0n ? null : fmt(roundDiv(num * 100n * 100n, den) * 1_000_000n, 2));

// ------------------------------------------------------------------ market data files
// The web build reads data next to the page; the Android app reads the published site's data.
const DATA_URL: string = import.meta.env.VITE_DATA_URL || `${import.meta.env.BASE_URL}data/`;
interface RawStock extends Stock { source: string | null; actions?: [string, string][] }
interface Retired { exchange: string; symbol: string; company_name: string; last_close: string; date: string }
interface Meta { generated_at: string; data_mode: string; markets: MarketStatus["markets"] }
let stocksP: Promise<RawStock[]> | null = null;
let metaP: Promise<Meta> | null = null;

async function getJson<T>(path: string): Promise<T> {
  const res = await fetch(`${DATA_URL}${path}`, { cache: "no-cache" });
  if (!res.ok) throw new ApiError(res.status, res.status === 404 ? "Not found" : `Could not load ${path}`);
  return res.json();
}
const allStocks = () => (stocksP ??= getJson<RawStock[]>("stocks.json").catch((e) => { stocksP = null; throw e; }));
const meta = () => (metaP ??= getJson<Meta>("meta.json").catch((e) => { metaP = null; throw e; }));
let retiredP: Promise<Retired[]> | null = null;
const retired = () => (retiredP ??= getJson<Retired[]>("retired.json").catch(() => []));
const keyOf = (s: { exchange: string; symbol: string }) => `${s.exchange}:${s.symbol}`;

// ------------------------------------------------------------------ exchange rates (balance is in INR)
interface FxFile { base: string; generated_at: string; rates: Record<string, { rate: string; as_of: string; source?: string }> }
interface Fx { rate: bigint; rateStr: string; as_of: string | null }
let fxP: Promise<FxFile> | null = null;
const fxFile = () => (fxP ??= getJson<FxFile>("fx.json").catch((): FxFile => { fxP = null; return { base: TRADING_RULES.baseCurrency, generated_at: "", rates: {} }; }));
const BASE = TRADING_RULES.baseCurrency;

// Last traded prices (NSE). The official close is used for every trade; this is shown next to it,
// because many websites (Google included) show the last trade instead.
interface LastTradeFile { date: string | null; prices: Record<string, string> }
let lastP: Promise<LastTradeFile> | null = null;
const lastTradeFile = () => (lastP ??= getJson<LastTradeFile>("last_trade.json").catch((): LastTradeFile => { lastP = null; return { date: null, prices: {} }; }));
/** Rate from `currency` to the balance currency, or null if missing or too old (never 1:1 by default). */
async function fxFor(currency: string | null | undefined): Promise<Fx | null> {
  if (!currency || currency === BASE) return { rate: S, rateStr: "1", as_of: null };
  const r = (await fxFile()).rates[currency];
  if (!r) return null;
  const ageDays = (Date.now() - Date.parse(r.as_of)) / 86_400_000;
  if (!(ageDays <= TRADING_RULES.maxFxAgeDays)) return null;
  return { rate: parse(r.rate), rateStr: r.rate, as_of: r.as_of };
}
async function requireFx(s: Stock): Promise<Fx> {
  const fx = await fxFor(s.currency);
  if (!fx) {
    throw new ApiError(409, `You can't buy or sell ${s.symbol} right now. Its price is in ${s.currency === "USD" ? "dollars" : s.currency}, and we don't have today's rate to change it into rupees. Please try again later.`);
  }
  return fx;
}
/** Native price (1e-8 units) converted to the balance currency. */
const toBase = (native: bigint, fx: Fx) => roundDiv(native * fx.rate, S);
/** Exact rupee amount for messages: every stored decimal place, at least 2 ("₹25,000.00", "₹5,012.3456"). */
const money = (u: bigint) => plainAmount(fmt(u, 8));

/** When the stock's latest price was set: that day's close in the exchange's time zone. */
const CURRENCY_TZ: Record<string, string> = {
  INR: "Asia/Kolkata", USD: "America/New_York", CAD: "America/Toronto", BRL: "America/Sao_Paulo", JPY: "Asia/Tokyo",
  HKD: "Asia/Hong_Kong", CNY: "Asia/Shanghai", KRW: "Asia/Seoul", AUD: "Australia/Sydney", GBP: "Europe/London", EUR: "Europe/Berlin",
};
function priceTime(s: Stock): string | null {
  if (!s.quote.snapshot_date) return null;
  const tz = s.exchange === "NSE" ? "Asia/Kolkata" : s.exchange === "NASDAQ" || s.exchange === "NYSE" ? "America/New_York" : CURRENCY_TZ[s.currency];
  const close = tz ? SESSIONS[tz]?.[1] : undefined;
  return tz && close !== undefined ? closeTimeUtc(s.quote.snapshot_date, tz, close) : `${s.quote.snapshot_date}T00:00:00.000Z`;
}

async function stockByKey(): Promise<Map<string, RawStock>> {
  return new Map((await allStocks()).map((s) => [keyOf(s), s]));
}
async function stockById(id: number): Promise<RawStock> {
  const s = (await allStocks()).find((x) => x.id === id);
  if (!s) throw new ApiError(404, "We could not find that company. Please go back to Find shares and choose it again.");
  return s;
}

// ------------------------------------------------------------------ local storage model
interface LUser { id: string; email: string; display_name: string; salt: string; hash: string; created_at: string }
interface LPortfolio { id: number; name: string; starting: string; current: string; is_active: boolean; archived_at: string | null; created_at: string }
// asof: latest price date the position reflects; later corporate actions rescale it.
// avg is the average cost per share in the balance currency (INR). base=true marks positions
// in foreign-currency stocks booked with an exchange rate (older ones are converted once, see syncData).
interface LHolding { portfolio_id: number; key: string; qty: string; avg: string; created_at: string; updated_at: string; asof?: string; base?: boolean }
interface LTxn {
  id: number; portfolio_id: number; key: string; type: "BUY" | "SELL"; qty: string; price: string; total: string;
  commission: string; balance_after: string; realized: string | null; executed_at: string; data_date: string;
  // price is in the stock's own currency; total/balance/realized are in INR.
  currency?: string; fx_rate?: string | null; fx_time?: string | null; price_base?: string; price_time?: string | null;
}
interface LData { seq: number; portfolios: LPortfolio[]; holdings: LHolding[]; transactions: LTxn[] }

const USERS_KEY = "stocksim.static.users";
const dataKey = (uid: string) => `stocksim.static.data.${uid}`;

function load<T>(key: string, fallback: T): T {
  try { const v = localStorage.getItem(key); return v ? (JSON.parse(v) as T) : fallback; } catch { return fallback; }
}
function save(key: string, value: unknown) {
  try { localStorage.setItem(key, JSON.stringify(value)); }
  catch { throw new ApiError(500, "Your browser is blocking storage, so the app can't save your shares."); }
}
const users = () => load<Record<string, LUser>>(USERS_KEY, {});
const nowIso = () => new Date().toISOString();

function currentUser(): LUser {
  const id = tokenStore.get();
  const u = id ? users()[id] : undefined;
  if (!u) { if (id) { tokenStore.clear(); window.dispatchEvent(new Event("stocksim:logout")); } throw new ApiError(401, "Not authenticated"); }
  return u;
}
function newPortfolio(d: LData, name = "My Portfolio"): LPortfolio {
  const start = fmt(q4(parse(STARTING)), 4);
  const p: LPortfolio = { id: ++d.seq, name, starting: start, current: start, is_active: true, archived_at: null, created_at: nowIso() };
  d.portfolios.push(p);
  return p;
}
function userData(): { d: LData; p: LPortfolio; commit: () => void } {
  const u = currentUser();
  const d = load<LData>(dataKey(u.id), { seq: 0, portfolios: [], holdings: [], transactions: [] });
  let p = d.portfolios.find((x) => x.is_active);
  if (!p) { p = newPortfolio(d); save(dataKey(u.id), d); }
  return { d, p, commit: () => save(dataKey(u.id), d) };
}
/**
 * Bring the active portfolio up to date with the latest market data:
 *  - splits / bonuses / demergers: rescale quantity and average cost so the
 *    position keeps its value (10 shares at 1,000 become 50 at 200 after a 1:5 split);
 *  - stocks removed from the app: close the position at its last price and
 *    credit the points back.
 */
async function syncData(): Promise<{ d: LData; p: LPortfolio; commit: () => void }> {
  const ud = userData();
  const { d, p } = ud;
  const mine = d.holdings.filter((h) => h.portfolio_id === p.id && parse(h.qty) > 0n);
  if (!mine.length) return ud;
  const [byKey, gone] = await Promise.all([stockByKey(), retired()]);
  const goneByKey = new Map(gone.map((r) => [keyOf(r), r]));
  let changed = false;
  for (const h of mine) {
    const s = byKey.get(h.key);
    if (s && s.currency !== BASE && !h.base) {
      // Bought before prices were converted: the INR spent bought "shares" at the raw USD price.
      // Rebook the same INR cost at price × rate (shares ÷ rate, cost per share × rate).
      const fx = await fxFor(s.currency);
      if (fx) {
        h.qty = fmt(roundDiv(parse(h.qty) * S, fx.rate), 8);
        h.avg = fmt(roundDiv(parse(h.avg) * fx.rate, S), 8);
        h.base = true;
        changed = true;
      }
    }
    if (s) {
      if (!s.actions?.length) continue;
      let asof = h.asof;
      if (!asof) {
        const buys = d.transactions.filter((t) => t.portfolio_id === p.id && t.key === h.key && t.type === "BUY");
        asof = buys.length ? buys.map((t) => t.data_date).sort()[buys.length - 1] : h.created_at.slice(0, 10);
      }
      let qty = parse(h.qty), avg = parse(h.avg);
      for (const [ex, ratio] of [...s.actions].sort((a, b) => a[0].localeCompare(b[0]))) {
        if (ex <= asof) continue;
        const r = parse(ratio);
        if (r <= 0n) continue;
        qty = roundDiv(qty * S, r);
        avg = roundDiv(avg * r, S);
        asof = ex;
        changed = true;
      }
      h.qty = fmt(qty, 8); h.avg = fmt(avg, 8); h.asof = asof;
    } else {
      const r = goneByKey.get(h.key);
      if (!r) continue;
      const qty = parse(h.qty);
      let price = parse(r.last_close);
      if (h.base) {
        const cur = (await allStocks()).find((x) => keyOf(x) === h.key)?.currency;
        const fx = await fxFor(cur);
        if (!fx) continue;
        price = toBase(price, fx);
      }
      const proceeds = mulQ4(qty, price);
      p.current = fmt(parse(p.current) + proceeds, 4);
      d.transactions.push({
        id: ++d.seq, portfolio_id: p.id, key: h.key, type: "SELL", qty: h.qty, price: fmt(price, 4), total: fmt(proceeds, 4),
        commission: fmt(0n, 4), balance_after: p.current, realized: fmt(proceeds - mulQ4(qty, parse(h.avg)), 4),
        executed_at: nowIso(), data_date: r.date,
      });
      d.holdings = d.holdings.filter((x) => x !== h);
      changed = true;
    }
  }
  if (changed) ud.commit();
  return ud;
}

const toUser = (u: LUser): User => ({ id: 0, email: u.email, display_name: u.display_name, is_admin: false, created_at: u.created_at });

async function hashPassword(password: string, saltB64?: string): Promise<{ salt: string; hash: string }> {
  const salt = saltB64 ? Uint8Array.from(atob(saltB64), (c) => c.charCodeAt(0)) : crypto.getRandomValues(new Uint8Array(16));
  const keyMat = await crypto.subtle.importKey("raw", new TextEncoder().encode(password), "PBKDF2", false, ["deriveBits"]);
  const bits = await crypto.subtle.deriveBits({ name: "PBKDF2", hash: "SHA-256", salt, iterations: 150_000 }, keyMat, 256);
  const b64 = (b: ArrayBuffer | Uint8Array) => btoa(String.fromCharCode(...new Uint8Array(b)));
  return { salt: b64(salt), hash: b64(bits) };
}

// ------------------------------------------------------------------ valuation
async function holdingsOut(d: LData, p: LPortfolio): Promise<Holding[]> {
  const byKey = await stockByKey();
  const mine = d.holdings.filter((h) => h.portfolio_id === p.id && parse(h.qty) > 0n);
  const fxs = new Map<string, Fx | null>();
  for (const h of mine) { const c = byKey.get(h.key)?.currency ?? BASE; if (!fxs.has(c)) fxs.set(c, await fxFor(c)); }
  const rows = mine.map((h) => {
    const s = byKey.get(h.key);
    const currency = s?.currency ?? BASE;
    const fx = fxs.get(currency) ?? null;
    const qty = parse(h.qty), avg = parse(h.avg);
    const close = s?.quote.latest_close ? parse(s.quote.latest_close) : null;
    const closeBase = close !== null && fx ? toBase(close, fx) : null;
    const cost = mulQ4(qty, avg);
    // Without a rate a foreign position is shown at what it cost, never at a 1:1 price.
    const value = closeBase !== null ? mulQ4(qty, closeBase) : cost;
    const day = s?.quote.change_points && fx ? mulQ4(qty, toBase(parse(s.quote.change_points), fx)) : 0n;
    const [exchange, symbol] = h.key.split(/:(.*)/s);
    return {
      raw: { value, cost, day },
      out: {
        stock_id: s?.id ?? -1, symbol, exchange, company_name: s?.company_name ?? symbol, sector: s?.sector ?? null,
        quantity: fmt(qty, 8), average_cost_points: fmt(avg, 8), cost_basis_points: fmt(cost, 4),
        latest_close: s?.quote.latest_close ?? null, price_date: s?.quote.snapshot_date ?? null,
        market_value_points: fmt(value, 4), unrealized_pnl_points: fmt(value - cost, 4),
        unrealized_pnl_percent: pct(value - cost, cost), day_change_points: fmt(day, 4), allocation_percent: "0.00",
        currency, fx_rate: fx?.rateStr ?? null, latest_close_base: closeBase !== null ? fmt(closeBase, 4) : null, fx_missing: !fx,
        change_percent: s?.quote.change_percent ?? null,
      } as Holding,
    };
  });
  const total = rows.reduce((a, r) => a + r.raw.value, 0n);
  rows.forEach((r) => (r.out.allocation_percent = pct(r.raw.value, total) ?? "0.00"));
  rows.sort((a, b) => (b.raw.value > a.raw.value ? 1 : b.raw.value < a.raw.value ? -1 : 0));
  return rows.map((r) => r.out);
}

async function summarize(d: LData, p: LPortfolio, holdings?: Holding[]): Promise<PortfolioSummary> {
  const hs = holdings ?? (await holdingsOut(d, p));
  const sum = (f: (h: Holding) => string) => hs.reduce((a, h) => a + parse(f(h)), 0n);
  const value = sum((h) => h.market_value_points), invested = sum((h) => h.cost_basis_points), day = sum((h) => h.day_change_points);
  const cash = parse(p.current), start = parse(p.starting);
  const total = cash + value;
  const realized = d.transactions.filter((t) => t.portfolio_id === p.id && t.realized).reduce((a, t) => a + parse(t.realized!), 0n);
  return {
    portfolio_id: p.id, name: p.name, starting_points: fmt(start, 4), available_points: fmt(cash, 4),
    invested_points: fmt(invested, 4), holdings_value_points: fmt(value, 4), total_value_points: fmt(total, 4),
    unrealized_pnl_points: fmt(value - invested, 4), realized_pnl_points: fmt(q4(realized), 4),
    total_return_points: fmt(total - start, 4), total_return_percent: pct(total - start, start) ?? "0.00",
    day_change_points: fmt(day, 4), day_change_percent: pct(day, total - day), created_at: p.created_at,
  };
}

async function txnOut(t: LTxn): Promise<Transaction> {
  const s = (await stockByKey()).get(t.key);
  const [exchange, symbol] = t.key.split(/:(.*)/s);
  return {
    id: t.id, stock_id: s?.id ?? -1, symbol, exchange, company_name: s?.company_name ?? symbol, transaction_type: t.type,
    quantity: t.qty, price_points_per_share: t.price, total_points: t.total, commission_points: t.commission,
    points_balance_after: t.balance_after, realized_pnl_points: t.realized, executed_at: t.executed_at, data_date: t.data_date,
    currency: t.currency ?? s?.currency ?? BASE, fx_rate: t.fx_rate ?? null, fx_time: t.fx_time ?? null,
    price_base: t.price_base ?? null, price_time: t.price_time ?? null,
  };
}

function paginate<T>(items: T[], page = 1, size = 25): Page<T> {
  const pages = Math.max(1, Math.ceil(items.length / size));
  return { items: items.slice((page - 1) * size, page * size), total: items.length, page, page_size: size, pages };
}

async function transactions(p: { page?: number; page_size?: number; type?: string; stock_id?: number }): Promise<Page<Transaction>> {
  const { d, p: pf } = await syncData();
  let key: string | undefined;
  if (p.stock_id) key = keyOf(await stockById(p.stock_id));
  const list = d.transactions
    .filter((t) => t.portfolio_id === pf.id && (!p.type || t.type === p.type) && (!key || t.key === key))
    .sort((a, b) => b.id - a.id);
  const pg = paginate(list, p.page, p.page_size);
  return { ...pg, items: await Promise.all(pg.items.map(txnOut)) };
}

async function marketStatus(): Promise<MarketStatus> {
  const m = await meta();
  return { data_mode: m.data_mode, generated_at: m.generated_at, markets: m.markets };
}

async function movers(limit = 5) {
  const all = (await allStocks()).filter((s) => s.is_active && s.quote.change_percent !== null);
  const cp = (s: Stock) => Number(s.quote.change_percent);
  return {
    gainers: all.filter((s) => cp(s) > 0).sort((a, b) => cp(b) - cp(a)).slice(0, limit),
    losers: all.filter((s) => cp(s) < 0).sort((a, b) => cp(a) - cp(b)).slice(0, limit),
  };
}

// ------------------------------------------------------------------ orders
const ZERO = 0n;
const COMMISSION = 0n;

async function orderResult(d: LData, p: LPortfolio, t: LTxn): Promise<OrderResult> {
  return { transaction: await txnOut(t), portfolio: await summarize(d, p) };
}

function checkUnusual(s: Stock, confirmed: boolean | undefined) {
  if (isUnusualMove(s.quote.change_percent) && !confirmed) {
    throw new ApiError(409, `The price of ${s.symbol} changed by a very big amount on its last trading day, so it may be wrong. Tick the box to say you still want to go ahead.`);
  }
}

/** The trade's price facts: native price, its INR value, the rate used and when each was set. */
function priceRecord(s: Stock, price: bigint, priceBase: bigint, fx: Fx) {
  return {
    price: fmt(price, 4), price_base: fmt(priceBase, 4), currency: s.currency || BASE,
    fx_rate: s.currency && s.currency !== BASE ? fx.rateStr : null, fx_time: fx.as_of,
    data_date: s.quote.snapshot_date!, price_time: priceTime(s),
  };
}

async function buy(body: { stock_id: number; amount_points?: string; quantity?: string; confirm_unusual?: boolean }): Promise<OrderResult> {
  const { d, p, commit } = await syncData();
  const s = await stockById(body.stock_id);
  if (!s.is_active) throw new ApiError(400, `${s.symbol} can't be bought right now`);
  if (!s.quote.latest_close || !s.quote.snapshot_date) throw new ApiError(409, `There is no price for ${s.symbol} yet`);
  if ((body.amount_points === undefined) === (body.quantity === undefined)) throw new ApiError(422, "Provide exactly one of amount_points or quantity");
  const fx = await requireFx(s);
  checkUnusual(s, body.confirm_unusual);
  // The same price the app displays (latest daily close), converted to INR.
  const price = parse(s.quote.latest_close);
  const priceBase = toBase(price, fx);
  if (priceBase <= 0n) throw new ApiError(409, `No valid price for ${s.symbol}`);
  let qty: bigint, total: bigint;
  if (body.amount_points !== undefined) {
    if (decimals(body.amount_points) > 4) throw new ApiError(422, "Please use at most 4 numbers after the dot, like 5000.50.");
    const budget = q4(parse(body.amount_points)) - COMMISSION;
    if (budget <= 0n) throw new ApiError(422, "Please type an amount bigger than ₹0, like 1000.");
    qty = (budget * S) / priceBase; // floor to 1e-8 of a share
    total = budget + COMMISSION; // an amount order spends exactly that amount
  } else {
    if (decimals(body.quantity!) > 8) throw new ApiError(422, "Quantity: at most 8 decimal places");
    qty = parse(body.quantity!);
    total = mulQ4(qty, priceBase) + COMMISSION;
  }
  if (qty <= 0n) throw new ApiError(422, "That amount is too small to buy any part of a share. Please type a bigger amount.");
  const cash = parse(p.current);
  if (total > cash) throw new ApiError(422, `You don't have enough money. This needs ${money(total)}, and you have ${money(cash)}.`);

  // Position limit: what you already hold in this stock plus this order, against total portfolio value.
  const key = keyOf(s);
  const holdings = await holdingsOut(d, p);
  const totalValue = cash + holdings.reduce((a, x) => a + parse(x.market_value_points), 0n);
  const held = parse(holdings.find((x) => `${x.exchange}:${x.symbol}` === key)?.market_value_points ?? "0");
  const cap = roundDiv(totalValue * BigInt(Math.round(TRADING_RULES.maxPositionPercent * 100)), 10_000n);
  if (held + total > cap) {
    const room = cap - held > 0n ? cap - held : 0n;
    throw new ApiError(422,
      `That is too much for one company. You can put at most ${money(cap)} into one company (${fractionWords(TRADING_RULES.maxPositionPercent)} of everything you have). ` +
      (held > 0n ? `You already have ${money(held)} in ${s.symbol}, so you` : "You") +
      (room > 0n ? ` can spend up to ${money(room)} more on ${s.symbol}.` : ` can't buy more ${s.symbol} right now.`));
  }

  let h = d.holdings.find((x) => x.portfolio_id === p.id && x.key === key);
  if (!h) { h = { portfolio_id: p.id, key, qty: "0", avg: "0", created_at: nowIso(), updated_at: nowIso(), base: true }; d.holdings.push(h); }
  const oldQty = parse(h.qty), oldAvg = parse(h.avg);
  const newQty = oldQty + qty;
  const newAvg = roundDiv(oldQty * oldAvg + total * S, newQty);
  h.qty = fmt(newQty, 8); h.avg = fmt(newAvg, 8); h.updated_at = nowIso(); h.base = true;
  if (!h.asof || h.asof < s.quote.snapshot_date) h.asof = s.quote.snapshot_date;
  p.current = fmt(cash - total, 4);
  const t: LTxn = {
    id: ++d.seq, portfolio_id: p.id, key, type: "BUY", qty: fmt(qty, 8), total: fmt(total, 4),
    commission: fmt(COMMISSION, 4), balance_after: p.current, realized: null, executed_at: nowIso(), ...priceRecord(s, price, priceBase, fx),
  };
  d.transactions.push(t);
  commit();
  return orderResult(d, p, t);
}

async function sell(body: { stock_id: number; quantity?: string; amount_points?: string; sell_all?: boolean; confirm_unusual?: boolean }): Promise<OrderResult> {
  const { d, p, commit } = await syncData();
  const s = await stockById(body.stock_id);
  const key = keyOf(s);
  const h = d.holdings.find((x) => x.portfolio_id === p.id && x.key === key);
  const owned = h ? parse(h.qty) : ZERO;
  if (!h || owned <= 0n) throw new ApiError(422, `You don't have any ${s.symbol} shares`);
  if (!s.quote.latest_close || !s.quote.snapshot_date) throw new ApiError(409, `There is no price for ${s.symbol} yet`);
  const given = [body.quantity !== undefined, body.amount_points !== undefined, !!body.sell_all].filter(Boolean).length;
  if (given !== 1) throw new ApiError(422, "Provide exactly one of quantity, amount_points or sell_all");
  const fx = await requireFx(s);
  checkUnusual(s, body.confirm_unusual);
  const price = parse(s.quote.latest_close);
  const priceBase = toBase(price, fx);
  let qty: bigint, proceeds: bigint;
  if (body.sell_all) { qty = owned; proceeds = mulQ4(qty, priceBase) - COMMISSION; }
  else if (body.amount_points !== undefined) {
    if (decimals(body.amount_points) > 4) throw new ApiError(422, "Please use at most 4 numbers after the dot, like 5000.50.");
    const amount = q4(parse(body.amount_points));
    if (amount <= 0n) throw new ApiError(422, "Please type an amount bigger than ₹0, like 1000.");
    qty = ((amount + COMMISSION) * S) / priceBase;
    if (qty > owned) throw new ApiError(422, `Your ${s.symbol} shares are only worth ${money(mulQ4(owned, priceBase))}`);
    proceeds = amount;
  } else {
    if (decimals(body.quantity!) > 8) throw new ApiError(422, "Quantity: at most 8 decimal places");
    qty = parse(body.quantity!);
    proceeds = mulQ4(qty, priceBase) - COMMISSION;
  }
  if (qty <= 0n) throw new ApiError(422, "Please choose how much to sell");
  if (qty > owned) throw new ApiError(422, `That is more ${s.symbol} than you have`);
  const realized = proceeds - mulQ4(qty, parse(h.avg));
  const remaining = owned - qty;
  if (remaining === 0n) d.holdings = d.holdings.filter((x) => x !== h);
  else { h.qty = fmt(remaining, 8); h.updated_at = nowIso(); }
  p.current = fmt(parse(p.current) + proceeds, 4);
  const t: LTxn = {
    id: ++d.seq, portfolio_id: p.id, key, type: "SELL", qty: fmt(qty, 8), total: fmt(proceeds, 4),
    commission: fmt(COMMISSION, 4), balance_after: p.current, realized: fmt(realized, 4), executed_at: nowIso(), ...priceRecord(s, price, priceBase, fx),
  };
  d.transactions.push(t);
  commit();
  return orderResult(d, p, t);
}

// ------------------------------------------------------------------ public API (same shape as the server API)
const RANGE_DAYS: Record<string, number | null> = { "1D": 1, "1W": 7, "1M": 31, "3M": 92, "6M": 183, "1Y": 366, "3Y": 3 * 366, "5Y": 5 * 366, ALL: null };

/**
 * History files (already adjusted for splits/bonuses/demergers):
 *   d0 first date, dd day gaps, c closes for every row; o/h/l/v only for the daily
 *   tail starting at row n (older rows are one close per week).
 */
/** Regular trading hours (local minutes from midnight) by exchange time zone, for the 1D chart's axis. */
const SESSIONS: Record<string, [number, number]> = {
  "America/New_York": [570, 960], "America/Toronto": [570, 960], "America/Sao_Paulo": [600, 1020],
  "Asia/Kolkata": [555, 930], "Asia/Calcutta": [555, 930], "Asia/Tokyo": [540, 930], "Asia/Hong_Kong": [570, 960],
  "Asia/Shanghai": [570, 900], "Asia/Seoul": [540, 930], "Australia/Sydney": [600, 960],
  "Europe/London": [480, 990], "Europe/Berlin": [540, 1050], "Europe/Paris": [540, 1050],
};
interface IntradayFile { d: string; tz: string; m: number[]; c: number[]; pc: number | null }
interface HistFile { source: string | null; d0: string | null; dd: number[]; c: number[]; n: number; o: number[]; h: number[]; l: number[]; v: number[] }
function expandHistory(f: HistFile): PricePoint[] {
  if (!f.d0) return [];
  const out: PricePoint[] = [];
  let t = Date.parse(`${f.d0}T00:00:00Z`);
  f.c.forEach((close, i) => {
    t += (f.dd[i] ?? 0) * 86_400_000;
    const j = i - f.n;
    const c = String(close);
    out.push(j >= 0
      ? { trade_date: new Date(t).toISOString().slice(0, 10), open: String(f.o[j]), high: String(f.h[j]), low: String(f.l[j]), close: c, volume: f.v[j] }
      : { trade_date: new Date(t).toISOString().slice(0, 10), open: c, high: c, low: c, close: c, volume: 0 });
  });
  return out;
}

export const staticApi = {
  // The static (kid-friendly) edition logs in with a nickname; older profiles used an email
  // address, which still works in the same field. Nothing leaves the device.
  register: async (email: string, password: string, display_name: string): Promise<TokenResponse> => {
    email = email.trim().toLowerCase();
    if (email.length < 2 || email.length > 40) throw new ApiError(422, "Please choose a username with 2 to 40 letters");
    if (password.length < 4) throw new ApiError(422, "Your password needs at least 4 letters or numbers");
    if (!display_name.trim()) display_name = email;
    const all = users();
    if (Object.values(all).some((u) => u.email === email)) throw new ApiError(409, "That username is already used on this device. Try another one, or log in.");
    const { salt, hash } = await hashPassword(password);
    const u: LUser = { id: crypto.randomUUID(), email, display_name: display_name.trim(), salt, hash, created_at: nowIso() };
    all[u.id] = u;
    save(USERS_KEY, all);
    tokenStore.set(u.id);
    userData();
    return { access_token: u.id, token_type: "bearer", expires_in: 0, user: toUser(u) };
  },
  login: async (email: string, password: string): Promise<TokenResponse> => {
    const u = Object.values(users()).find((x) => x.email === email.trim().toLowerCase());
    if (!u || (await hashPassword(password, u.salt)).hash !== u.hash) {
      throw new ApiError(401, "The username or password is not right. Profiles are saved on each device, so if you made yours on another device, make a new one here.");
    }
    return { access_token: u.id, token_type: "bearer", expires_in: 0, user: toUser(u) };
  },
  me: async (): Promise<User> => toUser(currentUser()),

  stocks: async (p: { q?: string; market?: string; exchange?: string; sector?: string; sort?: string; page?: number; page_size?: number }): Promise<Page<Stock>> => {
    let list = (await allStocks()).filter((s) => s.is_active);
    if (p.q) { const q = p.q.trim().toLowerCase(); list = list.filter((s) => s.symbol.toLowerCase().includes(q) || s.company_name.toLowerCase().includes(q)); }
    if (p.market === "US") list = list.filter((s) => s.exchange === "NASDAQ" || s.exchange === "NYSE");
    else if (p.market === "IN") list = list.filter((s) => s.exchange === "NSE");
    else if (p.market === "INDEX") list = list.filter((s) => s.exchange === "INDEX");
    if (p.exchange) list = list.filter((s) => s.exchange === p.exchange);
    if (p.sector) list = list.filter((s) => s.sector === p.sector);
    const num = (v: string | null) => (v === null ? null : Number(v));
    const by = (f: (s: Stock) => number | null, dir: 1 | -1) => (a: Stock, b: Stock) => {
      const x = f(a), y = f(b);
      if (x === null) return y === null ? 0 : 1;
      if (y === null) return -1;
      return (x - y) * dir || a.symbol.localeCompare(b.symbol);
    };
    const sorters: Record<string, (a: Stock, b: Stock) => number> = {
      symbol: (a, b) => a.symbol.localeCompare(b.symbol),
      name: (a, b) => a.company_name.localeCompare(b.company_name),
      change_percent: by((s) => num(s.quote.change_percent), 1),
      "-change_percent": by((s) => num(s.quote.change_percent), -1),
      price: by((s) => num(s.quote.latest_close), 1),
      "-price": by((s) => num(s.quote.latest_close), -1),
    };
    list = [...list].sort(sorters[p.sort ?? "symbol"] ?? sorters.symbol);
    return paginate(list, p.page, p.page_size ?? 50);
  },
  sectors: async (): Promise<string[]> =>
    [...new Set((await allStocks()).filter((s) => s.is_active && s.sector).map((s) => s.sector!))].sort(),
  stock: async (exchange: string, symbol: string): Promise<Stock> => {
    const s = (await stockByKey()).get(`${exchange.toUpperCase()}:${symbol.toUpperCase()}`);
    if (!s) throw new ApiError(404, `Stock ${exchange}:${symbol} not found`);
    const fx = await fxFor(s.currency);
    let last_trade: Stock["last_trade"] = null;
    if (s.exchange === "NSE") {
      const lt = await lastTradeFile();
      const price = lt.prices[s.symbol];
      if (price && lt.date && lt.date === s.quote.snapshot_date) last_trade = { price, date: lt.date };
    }
    return { ...s, fx: fx ? { rate: fx.rateStr, as_of: fx.as_of } : null, last_trade };
  },
  history: async (exchange: string, symbol: string, range: string): Promise<StockHistory> => {
    const s = await staticApi.stock(exchange, symbol);
    const file = `${s.exchange}_${s.symbol.replace(/[^A-Za-z0-9-]/g, "_")}.json`;
    if (range === "1D" && s.intraday) {
      // 5-minute prices of the latest trading day: "2026-12-04T09:15" style points.
      try {
        const f = await getJson<IntradayFile>(`intraday/${file}`);
        const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
        const pts = f.m.map((m, i) => {
          const c = String(f.c[i]);
          return { trade_date: `${f.d}T${hm(m)}`, open: c, high: c, low: c, close: c, volume: 0 };
        });
        // Previous close, from the same daily prices as the quote so "change that day" agrees everywhere.
        const q = s.quote;
        // The day's official close (closing auction) replaces the last 5-minute price once it is known.
        if (q?.snapshot_date === f.d && q.latest_close && pts.length) {
          const lastPt = pts[pts.length - 1];
          lastPt.close = lastPt.open = lastPt.high = lastPt.low = q.latest_close;
        }
        const prev = q?.snapshot_date === f.d ? q.previous_close : q?.snapshot_date && q.snapshot_date < f.d ? q.latest_close : f.pc != null ? String(f.pc) : null;
        const session = SESSIONS[f.tz] ?? null;
        let note: string | null = null;
        const lastM = f.m[f.m.length - 1];
        if (session && lastM + 5 < session[1] - 60) {
          // Still trading today, or a short session (e.g. 13:00 close on Christmas Eve)?
          const now = new Intl.DateTimeFormat("en-CA", { timeZone: f.tz, year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).formatToParts(new Date());
          const part = (t: string) => now.find((x) => x.type === t)?.value ?? "";
          const today = `${part("year")}-${part("month")}-${part("day")}`;
          const nowM = Number(part("hour")) * 60 + Number(part("minute"));
          note = today === f.d && nowM < session[1] ? `The market is open now. These are the prices so far, up to ${hm(lastM)}.` : `The market closed early that day, at ${hm(lastM)}.`;
        }
        return { stock_id: s.id, range, source: "yahoo_intraday", points: pts, session, note, prev_close: prev ?? null };
      } catch { /* fall back to the last two daily closes */ }
    }
    const f = await getJson<HistFile>(`history/${file}`);
    const all = expandHistory(f);
    if (range === "1D") return { stock_id: s.id, range, source: f.source, points: all.slice(-2) };
    const days = range in RANGE_DAYS ? RANGE_DAYS[range] : RANGE_DAYS["1Y"];
    const last = all.length ? Date.parse(all[all.length - 1].trade_date) : Date.now();
    const since = days ? new Date(last - days * 86_400_000).toISOString().slice(0, 10) : "";
    return { stock_id: s.id, range, source: f.source, points: all.filter((p) => p.trade_date >= since) };
  },
  marketStatus,

  dashboard: async (): Promise<Dashboard> => {
    const { d, p } = await syncData();
    const [{ gainers, losers }, recent, status] = await Promise.all([movers(5), transactions({ page: 1, page_size: 8 }), marketStatus()]);
    return { portfolio: await summarize(d, p), top_gainers: gainers, top_losers: losers, recent_transactions: recent.items, market_status: status };
  },
  portfolio: async (): Promise<PortfolioDetail> => {
    const { d, p } = await syncData();
    const holdings = await holdingsOut(d, p);
    return { ...(await summarize(d, p, holdings)), holdings };
  },
  holding: async (stockId: number): Promise<Holding | null> => {
    const { d, p } = await syncData();
    return (await holdingsOut(d, p)).find((h) => h.stock_id === stockId) ?? null;
  },
  transactions,
  archived: async (): Promise<PortfolioSummary[]> => {
    const { d } = userData();
    const old = d.portfolios.filter((x) => !x.is_active).sort((a, b) => (b.archived_at ?? "").localeCompare(a.archived_at ?? ""));
    return Promise.all(old.map((x) => summarize(d, x)));
  },
  buy,
  sell,
  reset: async (): Promise<PortfolioSummary> => {
    const { d, p, commit } = userData();
    p.is_active = false;
    p.archived_at = nowIso();
    const fresh = newPortfolio(d, p.name);
    commit();
    return summarize(d, fresh);
  },

  ingest: async (_market: string, _backfill_days?: number): Promise<IngestionRun> => {
    throw new ApiError(400, "Market data is refreshed automatically by GitHub Actions in this edition.");
  },
  ingestionRuns: async (): Promise<IngestionRun[]> => [],
};

// Exposed for unit checks in the browser console / tests.
export const _fixed = { parse, fmt, q4, mulQ4, roundDiv, pct, expandHistory };
