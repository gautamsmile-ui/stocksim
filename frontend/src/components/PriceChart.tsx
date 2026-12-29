import { Area, AreaChart, CartesianGrid, ReferenceLine, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PricePoint } from "../lib/types";
import { date } from "../lib/format";
import { amount, direction, moveWords } from "../lib/plain";
import { chartColors, useTheme } from "../lib/theme";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

const hm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const minutes = (d: string) => Number(d.slice(11, 13)) * 60 + Number(d.slice(14, 16));

/** A plain-language caption for the chart, and a fuller text version with the exact prices for screen readers. */
export function chartWords(data: PricePoint[], { intraday, prevClose, currency, over, name }: {
  intraday: boolean; prevClose: number | null; currency: string; over: string; name: string;
}): { caption: string; summary: string } {
  if (!data.length) return { caption: "", summary: "" };
  const first = data[0], last = data[data.length - 1];
  const when = (p: PricePoint) => (intraday ? `at ${p.trade_date.slice(11, 16)}` : `on ${date(p.trade_date.slice(0, 10))}`);
  const start = prevClose ?? Number(first.close);
  const pct = start > 0 ? ((Number(last.close) - start) / start) * 100 : null;
  const d = direction(pct);
  const hiP = data.reduce((a, p) => (Number(p.close) > Number(a.close) ? p : a));
  const loP = data.reduce((a, p) => (Number(p.close) < Number(a.close) ? p : a));
  const lead = intraday ? (prevClose != null ? "Compared with the day before, the price" : "Through the day, the price") : `${over}, the price`;
  const move = d === "same" ? "stayed about the same" : moveWords(pct).replace(/^Went/, "went");
  const caption = data.length < 2 ? `There is only one price here, from ${date(first.trade_date.slice(0, 10))}.`
    : `${lead} ${move}. It was highest ${when(hiP)} and lowest ${when(loP)}.`;
  const summary = `Chart of the price of 1 share of ${name}. ` +
    (prevClose != null ? `The day before it closed at ${amount(prevClose, currency)}. ` : `It starts at ${amount(first.close, currency)} ${when(first)}. `) +
    `It ends at ${amount(last.close, currency)} ${when(last)}. ` +
    `The highest price was ${amount(hiP.close, currency)} ${when(hiP)}. The lowest price was ${amount(loP.close, currency)} ${when(loP)}. ${caption}`;
  return { caption, summary };
}

export default function PriceChart({ data, intraday = false, session = null, prevClose = null, currency = "INR" }: { data: PricePoint[]; intraday?: boolean; session?: [number, number] | null; prevClose?: number | null; currency?: string }) {
  const { dark } = useTheme();
  const c = chartColors(dark);
  const series = data.map((p) => ({ d: p.trade_date, m: intraday ? minutes(p.trade_date) : 0, close: Number(p.close) }));
  // 1D: the axis covers the whole trading day, so a day that is still running (or closed early) shows as such.
  const lo = intraday ? Math.min(session ? session[0] : Infinity, ...series.map((p) => p.m)) : 0;
  const hi = intraday ? Math.max(session ? session[1] : -Infinity, ...series.map((p) => p.m)) : 0;
  const hourTicks: number[] = [];
  if (intraday) for (let t = Math.ceil(lo / 60) * 60; t <= hi; t += 60) hourTicks.push(t);
  const day = series[0]?.d.slice(0, 10) ?? "";
  const start = prevClose ?? series[0]?.close ?? 0;
  const up = series.length === 0 || series[series.length - 1].close >= start;
  // Keep the previous-close line inside the chart.
  const closes = series.map((p) => p.close).concat(prevClose ?? []);
  const yMin = Math.min(...closes), yMax = Math.max(...closes), pad = (yMax - yMin) * 0.05 || yMax * 0.01;
  const color = up ? c.up : c.down;
  const spanDays = series.length > 1 ? (Date.parse(series[series.length - 1].d) - Date.parse(series[0].d)) / 86_400_000 : 0;
  // Short ranges: "05 Dec"; a year or more: "Dec '24"; many years: "2014".
  const tick = (v: string) =>
    spanDays > 6 * 365 ? v.slice(0, 4)
    : spanDays > 300 ? `${MONTHS[Number(v.slice(5, 7)) - 1]} '${v.slice(2, 4)}`
    : date(v).slice(0, 6);
  return (
    <div className="h-72 w-full" aria-hidden="true">
      <ResponsiveContainer>
        <AreaChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={dark ? 0.35 : 0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={c.grid} strokeDasharray="3 3" vertical={false} />
          {intraday
            ? <XAxis dataKey="m" type="number" domain={[lo, hi]} ticks={hourTicks} tickFormatter={hm} tick={{ fontSize: 13, fill: c.axis }} tickLine={false} axisLine={false} />
            : <XAxis dataKey="d" tickFormatter={tick} tick={{ fontSize: 13, fill: c.axis }} minTickGap={56} tickLine={false} axisLine={false} />}
          <YAxis domain={prevClose != null ? [yMin - pad, yMax + pad] : ["auto", "auto"]} tick={{ fontSize: 13, fill: c.axis }} width={80} tickCount={4} allowDecimals={yMax >= 50 ? false : undefined}
            tickFormatter={(v: number) => amount(v, currency).replace(/\.00$/, "")} tickLine={false} axisLine={false} />
          <Tooltip
            formatter={(v: number) => [amount(v, currency), "Price of 1 share"]}
            labelFormatter={(l: string | number) => (intraday ? `${date(day)}, ${hm(Number(l))}` : date(String(l)))}
            contentStyle={{ borderRadius: 8, border: `1px solid ${c.tooltipBorder}`, background: c.tooltipBg, color: c.text, fontSize: 14 }}
            labelStyle={{ color: c.text }}
          />
          {prevClose != null && (
            <ReferenceLine y={prevClose} stroke={c.axis} strokeDasharray="4 4" ifOverflow="extendDomain"
              label={{ value: `Day before: ${amount(prevClose, currency)}`, position: "insideBottomLeft", fontSize: 13, fill: c.axis }} />
          )}
          <Area type="linear" dataKey="close" stroke={color} strokeWidth={2.5} fill="url(#fill)" dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
