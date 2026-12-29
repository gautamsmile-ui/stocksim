import { useState, type ReactNode } from "react";
import { useQuery } from "@tanstack/react-query";
import { Link, useParams } from "react-router-dom";
import { api } from "../lib/api";
import { date, dateTime } from "../lib/format";
import { aheadBehind, amount, changeSentence, cueWords, direction, gainDirection, holdingSummary, sharesHint, sharesWords, toneOf } from "../lib/plain";
import { isUnusualMove } from "../lib/tradingConfig";
import { Change, CompareBars, Empty, ErrorBox, ExchangeBadge, Explain, RangeBar, Say, Spinner, StatCard, UnreliableBadge, rangeWords } from "../components/ui";
import PriceChart, { chartWords } from "../components/PriceChart";
import TradePanel from "../components/TradePanel";
import TransactionsTable from "../components/TransactionsTable";
import SellDialog from "../components/SellDialog";
import type { Holding } from "../lib/types";

const RANGES = ["1D", "1W", "1M", "3M", "6M", "1Y", "5Y", "ALL"];
const RANGE_LABEL: Record<string, string> = { "1D": "1 day", "1W": "1 week", "1M": "1 month", "3M": "3 months", "6M": "6 months", "1Y": "1 year", "5Y": "5 years", ALL: "All" };
const OVER: Record<string, string> = { "1D": "Over that day", "1W": "Over the last week", "1M": "Over the last month", "3M": "Over the last 3 months", "6M": "Over the last 6 months", "1Y": "Over the last year", "5Y": "Over the last 5 years", ALL: "Over all the time we have" };
const SOURCES: Record<string, string> = {
  nse_bhavcopy: "the National Stock Exchange of India. Older prices are changed to match when a company splits its shares",
  nse_indices: "the National Stock Exchange of India",
  yahoo: "Yahoo Finance. Older prices are changed to match when a company splits its shares",
  yahoo_intraday: "Yahoo Finance, every 5 minutes",
  alpha_vantage: "Alpha Vantage",
  demo: "practice prices (not real market data)",
};

function Box({ label, value, note }: { label: string; value: ReactNode; note: string }) {
  return (
    <div className="rounded-2xl border border-slate-200 p-4">
      <div className="text-sm font-bold text-slate-600">{label}</div>
      <div className="mt-1 text-lg font-extrabold tabular-nums">{value}</div>
      <p className="mt-1 text-sm text-slate-600">{note}</p>
    </div>
  );
}

export default function StockDetail() {
  const { exchange = "", symbol = "" } = useParams();
  const [range, setRange] = useState("1Y");
  const [selling, setSelling] = useState<Holding | null>(null);
  const stock = useQuery({ queryKey: ["stock", exchange, symbol], queryFn: () => api.stock(exchange, symbol) });
  const history = useQuery({ queryKey: ["history", exchange, symbol, range], queryFn: () => api.history(exchange, symbol, range) });
  const stockId = stock.data?.id;
  const holding = useQuery({ queryKey: ["holding", stockId], queryFn: () => api.holding(stockId!), enabled: !!stockId });
  const portfolio = useQuery({ queryKey: ["portfolio"], queryFn: api.portfolio });
  const txns = useQuery({ queryKey: ["transactions", "stock", stockId], queryFn: () => api.transactions({ stock_id: stockId, page_size: 10 }), enabled: !!stockId });

  if (stock.isLoading) return <Spinner />;
  if (stock.error) return <ErrorBox error={stock.error} />;
  const s = stock.data!;
  const pts = history.data?.points ?? [];
  const last = pts[pts.length - 1];
  const rangeHigh = pts.length ? Math.max(...pts.map((p) => Number(p.high))) : null;
  const rangeLow = pts.length ? Math.min(...pts.map((p) => Number(p.low))) : null;
  const intraday = history.data?.source === "yahoo_intraday";
  const prevClose = intraday && history.data?.prev_close ? Number(history.data.prev_close) : null;
  const h = holding.data;
  // The change under the price follows the chosen range: the last day for "1 day", otherwise
  // the latest price compared with the first price of the range.
  const daily = range === "1D";
  const from = !daily && pts.length > 1 ? pts[0] : null;
  const overLabel = !daily && range !== "ALL" && s.first_date && pts.length && pts[0].trade_date.slice(0, 10) <= s.first_date
    ? "Since its first day of trading" : OVER[range];
  const headPct = daily
    ? s.quote.change_percent
    : from && Number(from.close) > 0 && s.quote.latest_close
      ? ((Number(s.quote.latest_close) - Number(from.close)) / Number(from.close)) * 100
      : null;

  const priceText = amount(s.quote.latest_close, s.currency);
  const rupees = s.currency !== "INR" && s.fx ? amount(Number(s.quote.latest_close) * Number(s.fx.rate)) : null;
  // The price the change is measured from: the day before (1 day), or the first price of the range.
  const fromPrice = daily ? s.quote.previous_close : from?.close ?? null;
  const fromLabel = daily ? "The day before" : from ? `On ${date(from.trade_date.slice(0, 10))}` : "";
  const headDir = direction(headPct);
  const chartText = chartWords(pts, { intraday, prevClose, currency: s.currency, over: overLabel, name: s.company_name });
  const lt = s.last_trade;
  const ltSame = lt && Number(lt.price) === Number(s.quote.latest_close);

  return (
    <div className="space-y-6">
      <Link to="/markets" className="text-sm font-bold text-brand-700 hover:underline">← Find shares</Link>
      <header>
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-2xl">{s.symbol}</h1>
          <ExchangeBadge exchange={s.exchange} />
          {!s.is_active && <span className="pill bg-slate-200 text-slate-700">Cannot be bought now</span>}
          {s.source === "demo" && <span className="pill bg-amber-100 text-amber-900">Practice prices</span>}
        </div>
        <p className="font-semibold text-slate-700">{s.company_name}</p>
        <p className="text-sm text-slate-600">{s.sector ?? (s.exchange === "INDEX" ? "Index" : "Company")}</p>
        {s.exchange === "INDEX" && (
          <p className="mt-2 max-w-xl rounded-xl bg-teal-50 px-3 py-2 text-sm text-teal-900">
            This is an index: one number that shows how a group of big companies is doing together. In this app, 1 unit costs the same as that number.
            {s.derived_from && ` This number is worked out from ${s.derived_from}, so it is close to, but not the same as, the official one.`}
            {s.source === "demo" && " This number is made up for practice."}
          </p>
        )}
      </header>

      <section aria-labelledby="price-h" className="space-y-4">
        <h2 id="price-h" className="text-lg">The price</h2>
        <div className="grid gap-4 md:grid-cols-2">
          <StatCard
            label={`Price of 1 share${lt ? " (official closing price)" : ""}`}
            value={<>{priceText}{rupees && <span className="block text-base font-bold text-slate-600">{rupees} in rupees</span>}</>}
            sub={`This is the price at the end of trading on ${date(s.quote.snapshot_date)}. It is the price used when you buy or sell here.`}
            hint={rupees && s.fx ? `The rupee price uses the dollar to rupee rate: $1 is ${amount(s.fx.rate)}${s.fx.as_of ? ` (rate from ${dateTime(s.fx.as_of)})` : ""}.` : undefined}
            speak={`Price of 1 share: ${priceText}${rupees ? `, which is ${rupees} in rupees` : ""}. Price from ${date(s.quote.snapshot_date)}.`}
          />
          <div className="card flex flex-col gap-2 p-5 sm:p-6">
            <div className="flex items-start justify-between gap-2">
              <div className="text-sm font-bold text-slate-600">{daily ? "Compared with the day before" : overLabel}</div>
              {fromPrice && <Say label="The change" text={`${cueWords(headPct)}. ${changeSentence(headPct)}. ${fromLabel} 1 share cost ${amount(fromPrice, s.currency)}. Now it costs ${priceText}.`} />}
            </div>
            {!daily && history.isLoading ? (
              <p className="text-sm text-slate-600">Working out the change…</p>
            ) : fromPrice ? (
              <>
                <Change pct={headPct} long className="text-base" />
                <CompareBars
                  rows={[
                    { label: fromLabel, value: Number(fromPrice), text: amount(fromPrice, s.currency), tone: "bg-slate-400" },
                    { label: "Now", value: Number(s.quote.latest_close), text: priceText, tone: headDir === "down" ? "bg-rose-600" : headDir === "up" ? "bg-emerald-600" : "bg-slate-600" },
                  ]}
                  caption={headDir === "up" ? "The bar for now is longer: 1 share costs more than it did."
                    : headDir === "down" ? "The bar for now is shorter: 1 share costs less than it did."
                    : "The bars are about the same length: the price hardly changed."}
                />
              </>
            ) : (
              <p className="text-sm text-slate-600">There are not enough past prices for this time yet.</p>
            )}
          </div>
          {lt && (
            <div className="card flex flex-col gap-1.5 p-5 sm:p-6">
              <div className="flex items-start justify-between gap-2">
                <div className="text-sm font-bold text-slate-600">Last trade of the day</div>
                <Say label="Last trade of the day" text={`Last trade of the day: ${amount(lt.price, s.currency)}`} />
              </div>
              <div className="text-2xl font-extrabold tabular-nums">{amount(lt.price, s.currency)}</div>
              <p className="text-sm text-slate-600">
                {ltSame ? "This is the same as the closing price."
                  : "This is the price of the very last trade that day. Google and many other websites show this one. The official closing price is worked out by the stock exchange from the last half hour of trading, so the two can be different."}
              </p>
            </div>
          )}
        </div>
        {isUnusualMove(s.quote.change_percent) && <UnreliableBadge />}
        <div className="extra grid gap-2 sm:grid-cols-2">
          <Explain term="price" />
          <Explain term={s.exchange === "INDEX" ? "index" : "share"} />
        </div>
      </section>

      {selling && portfolio.data && <SellDialog holding={selling} available={portfolio.data.available_points} onClose={() => setSelling(null)} />}
      <div className="grid gap-6 lg:grid-cols-3">
        <div className="min-w-0 space-y-6 lg:col-span-2">
          <section className="card p-5 sm:p-6" aria-labelledby="chart-h">
            <h2 id="chart-h" className="text-lg">How the price changed</h2>
            <p className="mb-3 text-sm text-slate-600">
              {intraday ? `Prices every 5 minutes on ${date(pts[0]?.trade_date.slice(0, 10))}.` : range === "1D" ? "The last two days." : ["5Y", "ALL"].includes(range) ? "One price a week, then one a day for the last 2 years." : "One price for each trading day."} Choose how far back to look:
            </p>
            <div className="mb-4 flex flex-wrap gap-1.5" role="group" aria-label="How far back to look">
              {RANGES.map((r) => (
                <button key={r} type="button" aria-pressed={range === r} onClick={() => setRange(r)}
                  className={`rounded-lg border px-3 py-1.5 text-sm font-semibold ${range === r ? "border-brand-600 bg-brand-600 text-white" : "border-slate-300 text-slate-700 hover:bg-slate-50"}`}>
                  {RANGE_LABEL[r] ?? r}
                </button>
              ))}
            </div>
            {history.isLoading ? <Spinner /> : history.error ? <ErrorBox error={history.error} /> : pts.length ? (
              <figure>
                <PriceChart data={pts} intraday={intraday} session={history.data?.session} prevClose={prevClose} currency={s.currency} />
                <figcaption className="mt-3 text-base font-semibold text-slate-700">{chartText.caption}</figcaption>
                <p className="sr-only">{chartText.summary}</p>
              </figure>
            ) : <Empty>No past prices yet.</Empty>}
            {pts.length > 0 && rangeHigh !== null && rangeLow !== null && (
              <div className="mt-5 border-t border-slate-200 pt-4">
                <h3 className="text-base font-bold">Lowest and highest price</h3>
                <RangeBar low={rangeLow} high={rangeHigh} value={Number(last.close)}
                  lowText={amount(rangeLow, s.currency)} highText={amount(rangeHigh, s.currency)}
                  caption={`${intraday ? "Through this day" : overLabel}, the price moved between the lowest and the highest price shown. The dot is the latest price. ${rangeWords(rangeLow, rangeHigh, Number(last.close))}`} />
              </div>
            )}
            {intraday && history.data?.note && <p className="mt-3 text-sm font-semibold text-slate-600">{history.data.note}</p>}
            {history.data?.source && (
              <p className="extra mt-3 text-sm text-slate-600">Prices from: {SOURCES[history.data.source] ?? history.data.source}</p>
            )}
          </section>

          {h && (
            <section className="card p-5 sm:p-6" aria-labelledby="yours-h">
              <div className="mb-1 flex items-center justify-between gap-2">
                <h2 id="yours-h" className="text-lg">Your {s.symbol} shares</h2>
                <button className="btn-danger px-4 py-2" onClick={() => setSelling(h)}>Sell</button>
              </div>
              <p className={`mb-4 font-bold ${toneOf(gainDirection(h.unrealized_pnl_points))}`}>{holdingSummary(h.unrealized_pnl_percent)}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <Box label="You have" value={sharesWords(h.quantity)} note={sharesHint(h.quantity) ? `That is ${sharesHint(h.quantity)}.` : "The number of shares you own."} />
                <Box label="You paid" value={amount(h.cost_basis_points)} note="All the money you spent on these shares." />
                <Box label="Worth now" value={amount(h.market_value_points)} note={`What they are worth at the price from ${date(h.price_date)}.`} />
                <Box label="If you sold now" value={<span className={toneOf(gainDirection(h.unrealized_pnl_points))}>{aheadBehind(h.unrealized_pnl_points)}</span>}
                  note="Ahead means you would get back more than you paid. Behind means less." />
              </div>
            </section>
          )}

          {txns.data && txns.data.items.length > 0 && (
            <div className="card extra p-5 sm:p-6">
              <h2 className="text-lg">When you bought and sold {s.symbol}</h2>
              <p className="mb-3 text-sm text-slate-600">Each line is one time you bought or sold. The newest is first.</p>
              <TransactionsTable items={txns.data.items} compact />
            </div>
          )}
        </div>
        <div className="min-w-0 lg:sticky lg:top-20 lg:self-start">
          <TradePanel stock={s} holding={h ?? null} portfolio={portfolio.data} />
        </div>
      </div>
    </div>
  );
}
