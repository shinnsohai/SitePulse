"use client";

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { MoneyMonth } from "@/lib/money";
import { formatDay } from "@/lib/dates";
import { money } from "@/lib/pay";

const SERIES = [{ key: "claimed", name: "Claimed", color: "#3772cf" }, { key: "cost", name: "All costs", color: "#c37d0d" }] as const;
const GRID = "#ededed";
const tick = { fill: "#5a5a5c", fontSize: 12 };
const short = (n: number) => `$${Math.abs(n) >= 1000 ? `${Math.round(n / 100) / 10}k` : Math.round(n)}`;

/** What was claimed on each day, against everything it cost. */
export function MoneyChart({ days }: { days: MoneyMonth["days"] }) {
  return (
    <>
      <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
        {SERIES.map((s) => <li key={s.key} className="flex items-center gap-2"><span aria-hidden className="h-0.5 w-4 rounded" style={{ background: s.color }} />{s.name}</li>)}
      </ul>
      <div className="mt-3 h-56">
        <ResponsiveContainer width="100%" height="100%">
          <LineChart data={days.map((d) => ({ ...d, n: Number(d.day.slice(8)) }))} margin={{ top: 8, right: 8, left: 0, bottom: 0 }} accessibilityLayer>
            <CartesianGrid vertical={false} stroke={GRID} />
            <XAxis dataKey="n" tick={tick} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={12} />
            <YAxis width={48} tick={tick} tickFormatter={short} tickLine={false} axisLine={false} />
            <Tooltip
              formatter={(v) => money(Number(v))} labelFormatter={(_, items) => (items?.[0] ? formatDay(items[0].payload.day) : "")}
              contentStyle={{ borderRadius: 8, border: "1px solid #e5e5e5", fontSize: 13 }} itemStyle={{ color: "#0a0a0a" }} labelStyle={{ color: "#0a0a0a", fontWeight: 600 }}
            />
            {SERIES.map((s) => <Line key={s.key} isAnimationActive={false} dataKey={s.key} name={s.name} stroke={s.color} strokeWidth={2} dot={days.length < 8 ? { r: 4, fill: s.color, stroke: "#fff", strokeWidth: 2 } : false} activeDot={{ r: 5 }} />)}
          </LineChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium">Show as table</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead><tr className="border-b text-left"><th className="py-1.5">Day</th>{SERIES.map((s) => <th key={s.key} className="text-right">{s.name}</th>)}</tr></thead>
          <tbody>{days.map((d) => <tr key={d.day} className="border-b last:border-0"><td className="py-1.5">{formatDay(d.day)}</td><td className="text-right">{money(d.claimed)}</td><td className="text-right">{money(d.cost)}</td></tr>)}</tbody>
        </table>
      </details>
    </>
  );
}
