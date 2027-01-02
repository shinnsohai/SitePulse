"use client";

import { useState } from "react";
import { markDays } from "@/app/admin/timecard-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { Choice, Tick } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { monthDays } from "@/lib/month-grid";

/** Marks days without work as a course or downtime, for one worker or several. */
export function DayMarksDialog({ workers, month, day, marked, onClose, onDone }: { workers: { id: string; name: string }[]; month: string; /** One day that was chosen before. */ day?: string; marked?: boolean; onClose: () => void; onDone?: () => void }) {
  const { pending, run } = useAction();
  const [kind, setKind] = useState<"Course" | "Downtime">("Course");
  const [undo, setUndo] = useState(marked ?? false);
  const days = monthDays(month);
  return (
    <FormDialog
      title="Course or downtime" submitLabel="Save" pending={pending} onClose={onClose}
      description={`For ${workers.length === 1 ? workers[0].name : `${workers.length} workers`}. Each day is paid as a normal day of 8 hours, and no client is charged for it.`}
      onSubmit={(v) => run(() => markDays(workers.map((w) => w.id), v.from, v.to, undo ? null : kind, v.note ?? ""), null, () => { onDone?.(); onClose(); })}
    >
      {workers.length > 1 && <p className="max-h-24 overflow-y-auto text-sm text-muted-foreground">{workers.map((w) => w.name).join(", ")}</p>}
      <div className="grid grid-cols-2 gap-4">
        <Field label="From" name="from" type="date" required min={days[0]} max={days[days.length - 1]} defaultValue={day} />
        <Field label="To" name="to" type="date" min={days[0]} max={days[days.length - 1]} defaultValue={day} hint="Empty: one day" />
      </div>
      {!undo && <Choice label="What it is" options={{ Course: "Course", Downtime: "Downtime, no work on site" }} value={kind} onChange={(e) => setKind(e.target.value as typeof kind)} />}
      {!undo && <Field label="Note (optional)" name="note" maxLength={300} hint="Of several days, Sundays and public holidays are left out. So is a day that they worked." />}
      <Tick label="Take the marks away instead" checked={undo} onChange={(e) => setUndo(e.target.checked)} />
    </FormDialog>
  );
}
