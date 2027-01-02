"use client";

import { Pencil, Plus, Trash2, X } from "lucide-react";
import { useId, useState } from "react";
import { deleteShiftOrPattern, savePattern, saveShift } from "@/app/admin/roster-actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { ShiftOptions } from "@/components/admin/roster-manager";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { RosterPattern, ShiftTime } from "@/lib/database.types";
import { LIMITS, patternLength, patternWords, shiftHours, shiftTimes } from "@/lib/roster-plan";

type DialogState = { name: "shift"; item: ShiftTime | null } | { name: "pattern"; item: RosterPattern | null } | { name: "delete"; what: "shift" | "pattern"; id: string; words: string } | null;
const BOX = "size-4 accent-primary";

export function ShiftsManager({ shifts, patterns }: { shifts: ShiftTime[]; patterns: RosterPattern[] }) {
  const { pending, run } = useAction();
  const canEdit = useAccess().allCompanies;
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);
  const buttons = (what: "shift" | "pattern", item: ShiftTime | RosterPattern, words: string) =>
    canEdit && (
      <TableCell className="space-x-2 text-right whitespace-nowrap">
        <Button variant="outline" size="icon-sm" title="Edit" aria-label={`Edit ${words}`} onClick={() => setOpen(what === "shift" ? { name: "shift", item: item as ShiftTime } : { name: "pattern", item: item as RosterPattern })}><Pencil aria-hidden /></Button>
        <Button variant="outline" size="icon-sm" title="Delete" aria-label={`Delete ${words}`} onClick={() => setOpen({ name: "delete", what, id: item.id, words })}><Trash2 aria-hidden /></Button>
      </TableCell>
    );
  return (
    <>
      <SharedListNote />
      <section aria-labelledby="shifts" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="shifts" className="font-heading text-xl font-semibold">Shifts</h2>
          {canEdit && <Button onClick={() => setOpen({ name: "shift", item: null })}><Plus aria-hidden /> Add shift</Button>}
        </div>
        <p className="max-w-3xl text-muted-foreground">
          The times tell workers when to come, and count towards the hour limits on the roster. Timecards still follow the hours of each package. When they clock in, workers choose Day or Night as before.
        </p>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Code</TableHead><TableHead>Name</TableHead><TableHead>Clocked as</TableHead><TableHead>Times</TableHead><TableHead className="text-right">Hours without break</TableHead>{canEdit && <TableHead><span className="sr-only">Actions</span></TableHead>}</TableRow></TableHeader>
            <TableBody>
              {shifts.length === 0 && <TableRow><TableCell colSpan={6} className="h-24 text-center text-base text-muted-foreground">No shifts yet. Until there are some, the roster says only Day or Night.</TableCell></TableRow>}
              {shifts.map((s) => (
                <TableRow key={s.id} className={s.is_active ? undefined : "text-muted-foreground"}>
                  <TableCell className="font-mono font-medium">{s.code}</TableCell>
                  <TableCell className="whitespace-normal">{s.name} {!s.is_active && <Badge variant="outline">Off</Badge>}</TableCell>
                  <TableCell>{s.kind}</TableCell>
                  <TableCell className="tabular-nums">{shiftTimes(s)}</TableCell>
                  <TableCell className="text-right tabular-nums">{shiftHours(s).toFixed(2)}{shiftHours(s) > LIMITS.dayHours && <p className="text-xs font-medium text-destructive">Over {LIMITS.dayHours} hours</p>}</TableCell>
                  {buttons("shift", s, `shift ${s.code}`)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
      <section aria-labelledby="patterns" className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 id="patterns" className="font-heading text-xl font-semibold">Patterns</h2>
          {canEdit && <Button onClick={() => setOpen({ name: "pattern", item: null })}><Plus aria-hidden /> Add pattern</Button>}
        </div>
        <p className="max-w-3xl text-muted-foreground">Days on and off that repeat. Give one to workers under &quot;Two weeks&quot;. The last day off of each week, or the Sunday when it is off, is marked as the rest day. Pay does not follow that yet.</p>
        <div className="overflow-hidden rounded-xl border bg-card">
          <Table>
            <TableHeader><TableRow><TableHead>Name</TableHead><TableHead>Days</TableHead><TableHead className="text-right">Repeats after</TableHead>{canEdit && <TableHead><span className="sr-only">Actions</span></TableHead>}</TableRow></TableHeader>
            <TableBody>
              {patterns.length === 0 && <TableRow><TableCell colSpan={4} className="h-24 text-center text-base text-muted-foreground">No patterns yet.</TableCell></TableRow>}
              {patterns.map((p) => (
                <TableRow key={p.id} className={p.is_active ? undefined : "text-muted-foreground"}>
                  <TableCell className="font-medium whitespace-normal">{p.name} {!p.is_active && <Badge variant="outline">Off</Badge>}</TableCell>
                  <TableCell className="whitespace-normal">{patternWords(p, shifts)}</TableCell>
                  <TableCell className="text-right tabular-nums">{patternLength(p)} days</TableCell>
                  {buttons("pattern", p, `pattern ${p.name}`)}
                </TableRow>
              ))}
            </TableBody>
          </Table>
        </div>
      </section>
      {open?.name === "shift" && <ShiftDialog shift={open.item} onClose={close} />}
      {open?.name === "pattern" && <PatternDialog pattern={open.item} shifts={shifts} onClose={close} />}
      {open?.name === "delete" && (
        <FormDialog
          title={`Delete ${open.words}?`} submitLabel="Delete" destructive pending={pending} onClose={close} description="Only one that was never used can be deleted. Switch off the others under Edit."
          onSubmit={() => run(() => deleteShiftOrPattern(open.what, open.id), "Deleted", close)}
        />
      )}
    </>
  );
}

function ShiftDialog({ shift: s, onClose }: { shift: ShiftTime | null; onClose: () => void }) {
  const id = useId();
  const { pending, run } = useAction();
  const [active, setActive] = useState(s?.is_active ?? true);
  return (
    <FormDialog title={s ? `Edit shift ${s.code}` : "Add a shift"} submitLabel={s ? "Save changes" : "Add shift"} pending={pending} onClose={onClose} onSubmit={(v) => run(() => saveShift(s?.id ?? null, v, active), "Shift saved", onClose)}>
      <div className="grid grid-cols-2 gap-4">
        <Field label="Code" name="code" required maxLength={8} placeholder="D1" defaultValue={s?.code} hint="Short, for the Excel roster" />
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-kind`}>Clocked as</Label>
          <NativeSelect id={`${id}-kind`} name="kind" defaultValue={s?.kind ?? "Day"}><option>Day</option><option>Night</option></NativeSelect>
        </div>
        <div className="col-span-2"><Field label="Name" name="name" required maxLength={80} placeholder="Day shift" defaultValue={s?.name} /></div>
        <Field label="Start" name="starts" type="time" required defaultValue={s?.starts.slice(0, 5)} />
        <Field label="Finish" name="ends" type="time" required defaultValue={s?.ends.slice(0, 5)} />
        <div className="col-span-2"><Field label="Break in minutes" name="break_minutes" type="number" required min={0} max={240} defaultValue={s?.break_minutes ?? 60} hint="Not counted as work" /></div>
      </div>
      {s && <label className="flex min-h-9 items-center gap-2.5"><input type="checkbox" className={BOX} checked={active} onChange={(e) => setActive(e.target.checked)} /> Can be chosen on the roster</label>}
    </FormDialog>
  );
}

type Step = { key: number; days: string; on: boolean; shift_id: string };
function PatternDialog({ pattern: p, shifts, onClose }: { pattern: RosterPattern | null; shifts: ShiftTime[]; onClose: () => void }) {
  const { pending, run } = useAction();
  const [active, setActive] = useState(p?.is_active ?? true);
  const [steps, setSteps] = useState<Step[]>(
    (p?.steps ?? [{ days: 4, on: true }, { days: 3, on: false }]).map((s, key) => ({ key, days: String(s.days), on: s.on, shift_id: s.shift_id ?? "" })),
  );
  const set = (key: number, change: Partial<Step>) => setSteps(steps.map((s) => (s.key === key ? { ...s, ...change } : s)));
  const total = steps.reduce((n, s) => n + (Number(s.days) || 0), 0);
  return (
    <FormDialog
      wide title={p ? "Edit the pattern" : "Add a pattern"} submitLabel={p ? "Save changes" : "Add pattern"} pending={pending} onClose={onClose}
      description="Once workers follow a pattern, its days stay as they are."
      onSubmit={(v) => run(() => savePattern(p?.id ?? null, { name: v.name, is_active: active, steps: steps.map((s) => ({ days: Number(s.days), on: s.on, shift_id: s.on && s.shift_id ? s.shift_id : null })) }), "Pattern saved", onClose)}
    >
      <Field label="Name" name="name" required maxLength={80} placeholder="4334" defaultValue={p?.name} />
      <ol className="space-y-2">
        {steps.map((s, i) => (
          <li key={s.key} className="flex flex-wrap items-center gap-2">
            <Input type="number" min={1} max={92} required aria-label={`Days of step ${i + 1}`} className="w-20" value={s.days} onChange={(e) => set(s.key, { days: e.target.value })} />
            <span>days</span>
            <NativeSelect aria-label={`Step ${i + 1} is`} className="w-24" value={s.on ? "on" : "off"} onChange={(e) => set(s.key, { on: e.target.value === "on" })}><option value="on">on</option><option value="off">off</option></NativeSelect>
            {s.on && (
              <NativeSelect aria-label={`Shift of step ${i + 1}`} className="w-64 flex-1" value={s.shift_id} onChange={(e) => set(s.key, { shift_id: e.target.value })}>
                <option value="">The shift chosen for the workers</option>
                <ShiftOptions shifts={shifts} current={s.shift_id} />
              </NativeSelect>
            )}
            <Button type="button" variant="outline" size="icon-sm" aria-label={`Remove step ${i + 1}`} disabled={steps.length <= 2} onClick={() => setSteps(steps.filter((x) => x.key !== s.key))}><X aria-hidden /></Button>
          </li>
        ))}
      </ol>
      <div className="flex items-center justify-between gap-3">
        <Button type="button" variant="outline" size="sm" disabled={steps.length >= 20} onClick={() => setSteps([...steps, { key: Math.max(...steps.map((s) => s.key)) + 1, days: "1", on: !steps.at(-1)!.on, shift_id: "" }])}><Plus aria-hidden /> Add step</Button>
        <p role="status">Repeats after {total} days</p>
      </div>
      {p && <label className="flex min-h-9 items-center gap-2.5"><input type="checkbox" className={BOX} checked={active} onChange={(e) => setActive(e.target.checked)} /> Can be given to workers</label>}
    </FormDialog>
  );
}
