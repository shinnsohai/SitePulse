"use client";

import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  LabelList,
  Line,
  LineChart,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from "recharts";
import { formatDay } from "@/lib/dates";
import type { DaySummary, Headcount } from "@/lib/attendance-report";

const COLORS = {
  Day: "#c37d0d",
  Night: "#3a3a3c",
  "Clocked In": "#3772cf",
  Completed: "#1ba673",
  Flagged: "#b93a3a",
};
const TREND = "#0a0a0a";
const INK = "#5a5a5c";
const GRID = "#ededed";
const tick = { fill: INK, fontSize: 12 };
const tooltip = {
  contentStyle: { borderRadius: 8, border: "1px solid #e5e5e5", fontSize: 13 },
  itemStyle: { color: "#0a0a0a" },
  labelStyle: { color: "#0a0a0a", fontWeight: 600 },
};

function Legend({ items }: { items: { name: keyof typeof COLORS; value?: number }[] }) {
  return (
    <ul className="flex flex-wrap gap-x-5 gap-y-1.5 text-sm">
      {items.map(({ name, value }) => (
        <li key={name} className="flex items-center gap-2">
          <span aria-hidden className="size-3 rounded-sm" style={{ background: COLORS[name] }} />
          {name}
          {value !== undefined && <span className="font-semibold tabular-nums">{value}</span>}
        </li>
      ))}
    </ul>
  );
}

const Empty = () => (
  <p className="flex h-64 items-center justify-center text-muted-foreground">No attendance for these filters.</p>
);

/** Upright bars, or one row per name when names are long or many. */
export function HeadcountChart({ label, data, rows = false }: { label: string; data: Headcount[]; rows?: boolean }) {
  if (data.length === 0) return <Empty />;
  return (
    <>
      <Legend items={[{ name: "Day" }, { name: "Night" }]} />
      <div className="mt-3 h-64" style={rows ? { height: Math.max(256, data.length * 32 + 32) } : undefined}>
        <ResponsiveContainer width="100%" height="100%">
          <BarChart
            data={data}
            layout={rows ? "vertical" : "horizontal"}
            margin={{ top: 8, right: 8, left: rows ? 0 : -20, bottom: 0 }}
            accessibilityLayer
          >
            <CartesianGrid vertical={rows} horizontal={!rows} stroke={GRID} />
            {rows ? (
              <>
                <XAxis type="number" allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
                <YAxis type="category" dataKey="name" width={110} interval={0} tick={tick} tickLine={false} axisLine={{ stroke: GRID }} />
              </>
            ) : (
              <>
                <XAxis dataKey="name" tick={tick} tickLine={false} axisLine={{ stroke: GRID }} />
                <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
              </>
            )}
            <Tooltip cursor={{ fill: "#f7f7f7" }} {...tooltip} />
            <Bar isAnimationActive={false} dataKey="Day" stackId="shift" fill={COLORS.Day} maxBarSize={24} stroke="#fff" strokeWidth={2} />
            <Bar
              isAnimationActive={false}
              dataKey="Night"
              stackId="shift"
              fill={COLORS.Night}
              maxBarSize={24}
              stroke="#fff"
              strokeWidth={2}
              radius={rows ? [0, 4, 4, 0] : [4, 4, 0, 0]}
            />
          </BarChart>
        </ResponsiveContainer>
      </div>
      <details className="mt-3 text-sm">
        <summary className="cursor-pointer font-medium">Show as table</summary>
        <table className="mt-2 w-full tabular-nums">
          <thead>
            <tr className="border-b text-left">
              <th className="py-1.5">{label}</th>
              <th className="text-right">Day</th>
              <th className="text-right">Night</th>
              <th className="text-right">Total</th>
            </tr>
          </thead>
          <tbody>
            {data.map((row) => (
              <tr key={row.name} className="border-b last:border-0">
                <td className="py-1.5">{row.name}</td>
                <td className="text-right">{row.Day}</td>
                <td className="text-right">{row.Night}</td>
                <td className="text-right font-semibold">{row.Day + row.Night}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </details>
    </>
  );
}

export function StatusChart({ data }: { data: DaySummary["byStatus"] }) {
  const total = data.reduce((sum, d) => sum + d.value, 0);
  if (total === 0) return <Empty />;
  return (
    <>
      <Legend items={data} />
      <div className="relative mt-3 h-64">
        <ResponsiveContainer width="100%" height="100%">
          <PieChart accessibilityLayer>
            <Pie isAnimationActive={false} data={data} dataKey="value" nameKey="name" innerRadius="66%" outerRadius="92%" stroke="#fff" strokeWidth={2}>
              {data.map((d) => (
                <Cell key={d.name} fill={COLORS[d.name]} />
              ))}
            </Pie>
            <Tooltip {...tooltip} />
          </PieChart>
        </ResponsiveContainer>
        <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center">
          <span className="font-heading text-4xl font-semibold">{total}</span>
          <span className="text-sm text-muted-foreground">{total === 1 ? "record" : "records"}</span>
        </div>
      </div>
    </>
  );
}

export function TrendChart({ data }: { data: { date: string; count: number }[] }) {
  const points = data.map((d) => ({ ...d, label: formatDay(d.date) }));
  return (
    <div className="h-56">
      <ResponsiveContainer width="100%" height="100%">
        <LineChart data={points} margin={{ top: 24, right: 28, left: -20, bottom: 0 }} accessibilityLayer>
          <CartesianGrid vertical={false} stroke={GRID} />
          <XAxis dataKey="label" tick={tick} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={12} />
          <YAxis allowDecimals={false} tick={tick} tickLine={false} axisLine={false} />
          <Tooltip cursor={{ stroke: "#888888" }} {...tooltip} />
          <Line
            isAnimationActive={false}
            type="linear"
            dataKey="count"
            name="Attendance"
            stroke={TREND}
            strokeWidth={2}
            dot={{ r: 4, fill: TREND, stroke: "#fff", strokeWidth: 2 }}
            activeDot={{ r: 6, stroke: "#fff", strokeWidth: 2 }}
          >
            <LabelList
              dataKey="count"
              content={({ x, y, value, index }) =>
                index === points.length - 1 ? (
                  <text x={Number(x)} y={Number(y) - 12} textAnchor="middle" fill="#0a0a0a" fontSize={13} fontWeight={600}>
                    {value}
                  </text>
                ) : null
              }
            />
          </Line>
        </LineChart>
      </ResponsiveContainer>
    </div>
  );
}
