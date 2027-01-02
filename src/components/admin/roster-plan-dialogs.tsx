"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import type { RosterWorker } from "@/app/admin/(dashboard)/roster/page";
import { applyPattern } from "@/app/admin/roster-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { Choice, Tick } from "@/components/admin/pay-parts";
import { loadGrid } from "@/components/admin/roster-excel";
import { type Lists, PlaceFields, Radios, ShiftOptions } from "@/components/admin/roster-manager";
import { useAction } from "@/components/admin/use-action";
import { Label } from "@/components/ui/label";
import type { GridPlace, PackageBriefing, RosterPattern } from "@/lib/database.types";
import { addDays, formatDay } from "@/lib/dates";
import { dayCode, type DayToSave, kindOf, moveDay, patternDays, patternWords, swapWorkers, type WorkerDays } from "@/lib/roster-plan";

const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;
type WithBriefings = Lists & { briefings: PackageBriefing[] };

type DayProps = WithBriefings & {
  worker: RosterWorker; day: string; today: string; last: string; days: WorkerDays; follows: boolean; pending: boolean; onClose: () => void; onSave: (changes: DayToSave[], words: string) => void;
};
export function DayDialog({ worker: w, day, today, last, days, follows, pending, onClose, onSave, ...lists }: DayProps) {
  const now = days[day];
  const many = (now?.places?.length ?? 0) > 1;
  const [kind, setKind] = useState(many ? "off" : now?.off === "Off" ? "off" : now?.off === "Rest" ? "rest" : "work");
  const place = now?.places?.[0];
  const choices = [
    ...(many ? [] : [{ value: "work", label: "Works" }]),
    { value: "off", label: "Day off" },
    { value: "rest", label: "Rest day of the week" },
    ...(now ? [{ value: "move", label: "Move this day to another day" }, { value: "clear", label: "Take off the roster" }] : []),
    ...(follows && !now?.by_pattern ? [{ value: "follow", label: "Follow the pattern again" }] : []),
  ];
  return (
    <FormDialog
      wide={kind === "work"} title={`${w.full_name}, ${formatDay(day)}`} submitLabel="Save" pending={pending} onClose={onClose}
      description={now ? `Now: ${dayCode(now, lists)}` : "Nothing is planned on this day yet."}
      onSubmit={(v) => {
        const one = { worker: w.id, day };
        if (kind === "move") return onSave(moveDay(w.id, day, v.to, { [w.id]: days }), "Days changed. Publish to tell the worker.");
        if (kind === "follow") return onSave([{ ...one, follow: true }], "Back to the pattern");
        if (kind !== "work") return onSave([{ ...one, ...(kind !== "clear" && { off: kind === "rest" ? "Rest" : "Off" }) }], "Day changed. Publish to tell the worker.");
        const places: GridPlace[] = [{
          shift: kindOf(v.shift, lists.shifts), package_id: v.package_id, ...(v.shift !== "Day" && v.shift !== "Night" && { shift_id: v.shift }), ...(v.sub_package_id && { sub_package_id: v.sub_package_id }),
          ...(v.role_id && { role_id: v.role_id }), ...(v.contact.trim() && { contact: v.contact.trim() }), ...(v.note.trim() && { note: v.note.trim() }),
        }];
        onSave([{ ...one, places }], "Day changed. Publish to tell the worker.");
      }}
    >
      {many && <p>This worker has several places on this day. Change them on the page <Link href={`/admin/roster?day=${day}`} className="font-medium underline">One day</Link>, or choose below.</p>}
      <Radios label="On this day" name="kind" choices={choices} value={kind} onChange={setKind} />
      {kind === "work" && <PlaceFields {...lists} current={place && { ...place, shift_id: place.shift_id ?? null }} ownTrade={w.trade} />}
      {kind === "move" && <MoveField day={day} today={today} last={last} days={days} lists={lists} />}
    </FormDialog>
  );
}

/** Only among the days on the screen, so that what is on the other day is known. */
function MoveField({ day, today, last, days, lists }: { day: string; today: string; last: string; days: WorkerDays; lists: Lists }) {
  const monday = addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
  const near = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => d !== day && d >= today && d <= last);
  if (near.length === 0) return <p role="alert">No other day of this week is left.</p>;
  return <Choice label="Change places with" name="to" required options={Object.fromEntries(near.map((d) => [d, `${formatDay(d)}: ${dayCode(days[d], lists) || "nothing planned"}`]))} hint="Another day of the same week." />;
}

type PatternProps = WithBriefings & { patterns: RosterPattern[]; chosen: RosterWorker[]; today: string; last: string; onClose: () => void; onDone: () => void };
export function PatternDialog({ patterns, chosen, today, last, onClose, onDone, ...lists }: PatternProps) {
  const id = useId();
  const { pending, run } = useAction();
  const active = patterns.filter((p) => p.is_active);
  const [patternId, setPatternId] = useState(active[0]?.id ?? "");
  const [begin, setBegin] = useState("1");
  const [from, setFrom] = useState(addDays(today, 1));
  const [replace, setReplace] = useState(false);
  const pattern = active.find((p) => p.id === patternId);
  const needsShift = pattern?.steps.some((s) => s.on && !s.shift_id) ?? false;
  const noShifts = needsShift && !lists.shifts.some((s) => s.is_active);
  return (
    <FormDialog
      wide title={`Give ${people(chosen.length)} a pattern`} submitLabel="Fill the roster" pendingLabel="Filling…" pending={pending} disabled={!pattern || noShifts} onClose={onClose}
      description="A pattern that they follow now ends the day before. Approved leave is left out. You can still change any day by hand."
      onSubmit={(v) => run(() => applyPattern(chosen.map((w) => w.id), { ...v, shift_id: v.shift_id ?? "" }, replace), null, onDone)}
    >
      {!pattern || noShifts ? (
        <p role="alert">Add {pattern ? "a shift" : "a pattern"} first, under <Link href="/admin/roster/shifts" className="font-medium underline">Shifts and patterns</Link>.</p>
      ) : (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <div className="space-y-1.5">
              <Label htmlFor={`${id}-pattern`}>Pattern</Label>
              <NativeSelect id={`${id}-pattern`} name="pattern_id" value={patternId} onChange={(e) => { setPatternId(e.target.value); setBegin("1"); }}>{active.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</NativeSelect>
              <p className="text-xs text-muted-foreground">{patternWords(pattern, lists.shifts)}</p>
            </div>
            {needsShift && (
              <div className="space-y-1.5">
                <Label htmlFor={`${id}-shift`}>Shift</Label>
                <NativeSelect id={`${id}-shift`} name="shift_id" required><ShiftOptions shifts={lists.shifts} /></NativeSelect>
              </div>
            )}
            <Field label="First day" name="from" type="date" required min={today} max={last} value={from} onChange={(e) => setFrom(e.target.value)} />
            <Field label="Fill up to" name="to" type="date" required min={from || today} max={last} defaultValue={last} hint="Up to 3 months ahead. Fill it further later on." />
            <div className="space-y-1.5 sm:col-span-2">
              <Label htmlFor={`${id}-begin`}>The first day is</Label>
              <NativeSelect id={`${id}-begin`} name="begin" value={begin} onChange={(e) => setBegin(e.target.value)}>{patternDays(pattern).map((words, i) => <option key={i} value={i + 1}>Day {i + 1} of the pattern: {words}</option>)}</NativeSelect>
              <p className="text-xs text-muted-foreground">Give each crew another day here, so that some are on while others are off.</p>
            </div>
          </div>
          <PlaceFields {...lists} shift={false} note={false} />
          <Tick label="Replace what these workers have on those days already" hint="Otherwise days with a place, and days off set by hand, stay as they are." checked={replace} onChange={(e) => setReplace(e.target.checked)} />
        </>
      )}
    </FormDialog>
  );
}

type SwapProps = Lists & { a: RosterWorker; b: RosterWorker; from: string; today: string; last: string; pending: boolean; onClose: () => void; onSave: (changes: DayToSave[], words: string) => void };
export function SwapDialog({ a, b, from, today, last, pending, onClose, onSave, ...lists }: SwapProps) {
  const [first, setFirst] = useState(from < today ? today : from);
  const [until, setUntil] = useState(addDays(first, 6) > last ? last : addDays(first, 6));
  const range = `${first} ${until}`;
  const ok = Boolean(first && until) && first <= until && first >= today && until <= last;
  const [loaded, setLoaded] = useState<{ range: string; grid: Record<string, WorkerDays> | string } | null>(null);
  useEffect(() => {
    if (!ok) return;
    let stop = false;
    void loadGrid(first, until).then((grid) => !stop && setLoaded({ range, grid }));
    return () => { stop = true; };
  }, [first, until, range, ok]);
  const grid = ok && loaded?.range === range ? loaded.grid : null;
  const days: string[] = [];
  if (ok) for (let d = first; d <= until; d = addDays(d, 1)) days.push(d);
  const changes = grid && typeof grid !== "string" ? swapWorkers(a, b, days, grid, lists.trades) : [];
  return (
    <FormDialog
      wide title="Swap two workers" submitLabel="Swap" pending={pending} disabled={changes.length === 0} onClose={onClose}
      description={`${a.full_name} does the work of ${b.full_name}, and the other way round. Both keep their own trade, unless the job is for another one. Their patterns go on after these days.`}
      onSubmit={() => onSave(changes, "Swapped. Publish to tell both workers.")}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="From" type="date" required min={today} max={last} value={first} onChange={(e) => setFirst(e.target.value)} />
        <Field label="To" type="date" required min={first || today} max={last} value={until} onChange={(e) => setUntil(e.target.value)} />
      </div>
      <div role="status">
        {!ok ? <p>Choose the days.</p> : grid === null ? <p className="text-muted-foreground">Loading…</p> : typeof grid === "string" ? <p className="text-destructive">{grid}</p> : changes.length === 0 ? <p>Both have the same on these days, so there is nothing to swap.</p> : (
          <ul className="max-h-64 divide-y overflow-y-auto rounded-lg border text-sm">
            {days.filter((d) => changes.some((c) => c.day === d)).map((d) => (
              <li key={d} className="grid grid-cols-[7rem_1fr_1fr] gap-2 px-3 py-2">
                <span className="font-medium">{formatDay(d)}</span>
                {[[a, b], [b, a]].map(([who, other]) => <span key={who.id}><span className="block text-xs text-muted-foreground">{who.full_name} gets</span>{dayCode(grid[other.id]?.[d], lists) || "nothing"}</span>)}
              </li>
            ))}
          </ul>
        )}
      </div>
    </FormDialog>
  );
}
