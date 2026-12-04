import { Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { PricePoint } from "../lib/types";
import { date, points } from "../lib/format";

export default function PriceChart({ data }: { data: PricePoint[] }) {
  const series = data.map((p) => ({ d: p.trade_date, close: Number(p.close) }));
  const up = series.length < 2 || series[series.length - 1].close >= series[0].close;
  const color = up ? "#059669" : "#e11d48";
  return (
    <div className="h-72 w-full">
      <ResponsiveContainer>
        <AreaChart data={series} margin={{ top: 8, right: 8, left: 0, bottom: 0 }}>
          <defs>
            <linearGradient id="fill" x1="0" y1="0" x2="0" y2="1">
              <stop offset="0%" stopColor={color} stopOpacity={0.25} />
              <stop offset="100%" stopColor={color} stopOpacity={0} />
            </linearGradient>
          </defs>
          <CartesianGrid stroke="#e2e8f0" strokeDasharray="3 3" vertical={false} />
          <XAxis dataKey="d" tickFormatter={(v: string) => date(v).slice(0, 6)} tick={{ fontSize: 11, fill: "#64748b" }} minTickGap={40} tickLine={false} axisLine={false} />
          <YAxis domain={["auto", "auto"]} tick={{ fontSize: 11, fill: "#64748b" }} width={64} tickFormatter={(v: number) => points(v, 0)} tickLine={false} axisLine={false} />
          <Tooltip
            formatter={(v: number) => [points(v), "Close"]}
            labelFormatter={(l: string) => date(l)}
            contentStyle={{ borderRadius: 8, border: "1px solid #e2e8f0", fontSize: 12 }}
          />
          <Area type="monotone" dataKey="close" stroke={color} strokeWidth={2} fill="url(#fill)" dot={false} isAnimationActive={false} />
        </AreaChart>
      </ResponsiveContainer>
    </div>
  );
}
