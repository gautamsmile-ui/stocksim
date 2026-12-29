import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";
import { amount, partWords } from "../lib/plain";
import { chartColors, useTheme } from "../lib/theme";

const COLORS = ["#2f6fed", "#10b981", "#f59e0b", "#8b5cf6", "#ef4444", "#06b6d4", "#84cc16", "#ec4899", "#64748b", "#14b8a6"];

export default function AllocationChart({ items }: { items: { name: string; value: number }[] }) {
  const top = items.slice(0, 9);
  const rest = items.slice(9).reduce((s, i) => s + i.value, 0);
  const data = rest > 0 ? [...top, { name: "Other", value: rest }] : top;
  const total = data.reduce((s, i) => s + i.value, 0);
  const c = chartColors(useTheme().dark);
  return (
    <div className="flex flex-col items-center gap-4 sm:flex-row lg:flex-col xl:flex-row">
      <div className="h-48 w-48 shrink-0" aria-hidden="true" ref={(el) => el?.setAttribute("inert", "")}>
        <ResponsiveContainer>
          <PieChart>
            <Pie data={data} dataKey="value" nameKey="name" innerRadius={50} outerRadius={80} paddingAngle={1} isAnimationActive={false} stroke={c.tooltipBg}>
              {data.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
            </Pie>
            <Tooltip formatter={(v: number) => amount(v)} contentStyle={{ borderRadius: 8, fontSize: 12, background: c.tooltipBg, border: `1px solid ${c.tooltipBorder}` }} itemStyle={{ color: c.text }} />
          </PieChart>
        </ResponsiveContainer>
      </div>
      <ul className="w-full space-y-1.5 text-sm">
        {data.map((d, i) => (
          <li key={d.name} className="flex items-start gap-2">
            <span className="mt-1.5 h-2.5 w-2.5 shrink-0 rounded-sm" style={{ background: COLORS[i % COLORS.length] }} />
            <span className="min-w-0">
              <span className="block font-semibold">{d.name}</span>
              <span className="block text-slate-500">{amount(d.value)} · {partWords(total ? (d.value / total) * 100 : 0)}</span>
            </span>
          </li>
        ))}
      </ul>
    </div>
  );
}
