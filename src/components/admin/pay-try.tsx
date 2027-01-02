"use client";

import Link from "next/link";
import { useState } from "react";
import { Field } from "@/components/admin/form-dialog";
import { Choice } from "@/components/admin/pay-parts";
import { Button } from "@/components/ui/button";
import type { PayItem, RestDaySwap } from "@/lib/database.types";
import { formatDay } from "@/lib/dates";
import { isRestDay } from "@/lib/leave-balance";
import { monthDays } from "@/lib/month-grid";
import { currentOr, type DayKind, isSaturday, money, monthPay, type PayDay, type PayRow } from "@/lib/pay";
import type { PayListWorker } from "@/lib/pay-data";
import type { PaySet } from "@/lib/pay-excel";
import { cn } from "@/lib/utils";

type Props = { sets: PaySet[]; items: PayItem[]; workers: PayListWorker[]; holidays: string[]; swaps: RestDaySwap[]; month: string };
type Typed = { hours?: string; away?: "paid leave" | "unpaid"; night?: boolean };
const TONE: Record<DayKind, string> = { "Normal day": "", "Rest day": "bg-muted", "Public holiday": "bg-[#fdf0dc] dark:bg-caution/20" };

/** Works out a month's pay from hours that are typed here. Nothing is saved. */
export function PayTry({ sets, items, workers, holidays, swaps, month: first }: Props) {
  const [workerId, setWorkerId] = useState("");
  const [setId, setSetId] = useState(sets[0]?.id ?? "");
  const [rate, setRate] = useState("10");
  const [month, setMonth] = useState(first);
  const [typed, setTyped] = useState<Record<string, Typed>>({});

  const days = /^20\d\d-\d\d$/.test(month) ? monthDays(month) : [];
  const last = days.at(-1) ?? `${first}-28`;
  const worker = workers.find((w) => w.id === workerId);
  const pay = worker && currentOr(worker.pays, last);
  const set = sets.find((s) => s.id === (pay?.set_id ?? setId));
  const version = set && currentOr(set.versions, last);
  const facts = { rest_day: pay?.rest_day ?? version?.settings.rest_day ?? "Sunday", swaps: swaps.filter((s) => s.worker_id === workerId).map((s) => ({ from: s.from_day, to: s.to_day })) } as const;
  const kindOf = (day: string): DayKind => (isRestDay(day, facts) ? "Rest day" : holidays.includes(day) ? "Public holiday" : "Normal day");
  const list = days.map((day): PayDay => {
    const kind = kindOf(day);
    const t = typed[day] ?? {};
    if (worker?.leave && day < worker.leave.joined_on) return { day, kind, hours: 0, away: "unpaid" };
    const usual = kind === "Normal day" ? String((isSaturday(day) && version?.settings.saturday_hours) || (version?.settings.day_hours ?? 8)) : "0";
    return { day, kind, hours: t.away ? 0 : Math.min(24, Math.max(0, Number(t.hours ?? usual) || 0)), night: t.night, away: t.away };
  });
  const result = set && version && days.length > 0 ? monthPay({ basis: set.basis, ...version }, pay ? { ...pay, rate: Number(pay.rate) } : { rate: Number(rate) || 0, own: {}, items: {} }, list, items) : null;
  const change = (day: string, part: Typed) => setTyped({ ...typed, [day]: { ...typed[day], ...part } });

  return (
    <>
      <p className="max-w-3xl text-muted-foreground">See what a month pays, line by line, before you use a rule. Type hours after the meal break. Nothing here is saved, and no worker sees it. <Link href="/admin/pay/rules" className="underline underline-offset-4">Back to the pay rules</Link></p>
      <div className="grid max-w-4xl gap-3 sm:grid-cols-4">
        <Choice label="Worker" value={workerId} onChange={(e) => setWorkerId(e.target.value)} options={{ "": "Nobody, only the rules", ...Object.fromEntries(workers.map((w) => [w.id, `${w.full_name} (${w.worker_code})`])) }} />
        {!worker && <Choice label="Rule set" value={setId} onChange={(e) => setSetId(e.target.value)} options={Object.fromEntries(sets.map((s) => [s.id, s.name]))} />}
        {!worker && <Field label={set?.basis === "month" ? "Dollars a month" : "Dollars an hour"} inputMode="decimal" value={rate} onChange={(e) => setRate(e.target.value)} />}
        <Field label="Month" type="month" min="2026-12" value={month} onChange={(e) => setMonth(e.target.value)} />
      </div>
      <div className="grid items-start gap-5 xl:grid-cols-[1fr_26rem]">
        <section aria-label="Days" className="rounded-xl border bg-card p-4">
          <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
            <h2 className="font-semibold">Hours of each day</h2>
            <Button variant="outline" size="sm" disabled={Object.keys(typed).length === 0} onClick={() => setTyped({})}>Start again</Button>
          </div>
          <ul className="grid gap-2 sm:grid-cols-2">
            {list.map((d) => (
              <li key={d.day} className={cn("space-y-1.5 rounded-lg border p-2.5 text-sm", TONE[d.kind])}>
                <p className="flex justify-between gap-2"><span className="font-medium">{formatDay(d.day)}</span>{d.kind !== "Normal day" && <span className="text-muted-foreground">{d.kind}</span>}</p>
                <div className="flex items-center gap-2">
                  <input
                    aria-label={`Hours on ${formatDay(d.day)}`} inputMode="decimal" disabled={Boolean(d.away)} value={d.away ? "" : (typed[d.day]?.hours ?? String(d.hours))} onChange={(e) => change(d.day, { hours: e.target.value })}
                    className="h-8 w-14 rounded-md border border-input bg-card px-2 tabular-nums outline-none focus-visible:ring-3 focus-visible:ring-ring/50 disabled:opacity-50"
                  />
                  <select
                    aria-label={`At work or away on ${formatDay(d.day)}`} value={d.away ?? ""} onChange={(e) => change(d.day, { away: (e.target.value || undefined) as Typed["away"] })}
                    className="h-8 min-w-0 flex-1 rounded-md border border-input bg-card px-1.5 outline-none focus-visible:ring-3 focus-visible:ring-ring/50"
                  >
                    <option value="">Worked</option><option value="paid leave">Paid leave</option><option value="unpaid">Unpaid</option>
                  </select>
                  <label className="flex items-center gap-1"><input type="checkbox" className="accent-primary" checked={d.night ?? false} onChange={(e) => change(d.day, { night: e.target.checked })} /> Night</label>
                </div>
              </li>
            ))}
          </ul>
        </section>
        {result && (
          <section aria-label="Pay" className="space-y-3 rounded-xl border bg-card p-5 text-sm xl:sticky xl:top-4">
            <h2 className="text-lg font-semibold">{set!.name}</h2>
            <p className="text-muted-foreground">{Math.round(result.hours * 100) / 100} hours worked, {result.unpaid} unpaid {result.unpaid === 1 ? "day" : "days"}</p>
            <Lines rows={result.earnings} />
            {result.additions.length > 0 && <Lines title="Allowances" rows={result.additions} />}
            <Total name="Total pay" amount={result.gross} />
            {result.deductions.length > 0 && <><Lines title="Deductions" rows={result.deductions} /><Total name="After deductions" amount={result.net} /></>}
            {pay?.cpf && <p className="text-muted-foreground">CPF is not in this sum. HR enters it each month.</p>}
            {result.warnings.map((w) => <p key={w} role="alert" className="rounded-lg border border-caution p-3">{w}</p>)}
          </section>
        )}
      </div>
    </>
  );
}

const Lines = ({ title, rows }: { title?: string; rows: PayRow[] }) => (
  <div>
    {title && <h3 className="font-medium">{title}</h3>}
    <ul className="divide-y">
      {rows.map((r, i) => (
        <li key={i} className="flex items-baseline justify-between gap-3 py-2">
          <span><span className="font-medium">{r.name}</span><span className="block text-muted-foreground">{r.sum}</span></span>
          <span className="tabular-nums">{money(r.amount)}</span>
        </li>
      ))}
    </ul>
  </div>
);
const Total = ({ name, amount }: { name: string; amount: number }) => <p className="flex justify-between border-t pt-2 text-base font-semibold"><span>{name}</span><span className="tabular-nums">{money(amount)}</span></p>;
