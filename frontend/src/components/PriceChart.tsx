import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PricePoint } from "../lib/types";
import { date, points } from "../lib/format";
import { chartColors, useTheme } from "../lib/theme";

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export default function PriceChart({ data, intraday = false }: { data: PricePoint[]; intraday?: boolean }) {
  const { dark } = useTheme();
  const c = chartColors(dark);
  const series = data.map((p) => ({ d: p.trade_date, close: Number(p.close) }));
  const up = series.length < 2 || series[series.length - 1].close >= series[0].close;
  const color = up ? c.up : c.down;
  const spanDays = series.length > 1 ? (Date.parse(series[series.length - 1].d) - Date.parse(series[0].d)) / 86_400_000 : 0;
  // Short ranges: "05 Dec"; a year or more: "Dec '24"; many years: "2014".
  const tick = (v: string) =>
    intraday ? v.slice(11, 16)
    : spanDays > 6 * 365 ? v.slice(0, 4)
    : spanDays > 300 ? `${MONTHS[Number(v.slice(5, 7)) - 1]} '${v.slice(2, 4)}`
    : date(v).slice(0, 6);
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <AreaChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={dark ? 0.35 : 0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke={c.grid} strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="d" tickFormatter={tick} tick={{ fontSize: 11, fill: c.axis }} minTickGap={40} tickLine={false} axisLine={false} />
          <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: c.axis }} width={64} tickFormatter={(v: number) => points(v, 0)} tickLine={false} axisLine={false} />
          <Tooltip
            formatter={(v: number) => [points(v), "Price"]}
            labelFormatter={(l: string) => (intraday ? `${date(l.slice(0, 10))}, ${l.slice(11, 16)}` : date(l))}
            contentStyle={{ borderRadius: 8, border: `1px solid ${c.tooltipBorder}`, background: c.tooltipBg, color: c.text, fontSize: 12 }}
            labelStyle={{ color: c.text }}
          />
          <Area type="monotone" dataKey="close" stroke={color} strokeWidth={2} fill="url(#fill)" dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
