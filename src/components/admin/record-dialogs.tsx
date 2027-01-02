"use client";

import { Search } from "lucide-react";
import { useEffect, useId, useState } from "react";
import { bringBackRecord, deleteRecord, findWorkers, type FoundWorker, saveRecord } from "@/app/admin/attendance-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { correctionTimes } from "@/lib/corrections";
import type { AttendanceChangeRow, AttendanceReportRow, Package, Shift, SubPackage } from "@/lib/database.types";
import { formatDay, formatTime } from "@/lib/dates";
import { NO_SITE } from "@/lib/work-scope";

export type Places = {
  packages: Pick<Package, "id" | "name" | "site" | "is_active">[];
  subPackages: Pick<SubPackage, "id" | "name" | "package_id" | "is_active">[];
};
export type EditedRecord = Pick<
  AttendanceReportRow,
  "id" | "worker_id" | "worker_name" | "worker_code" | "attendance_date" | "shift" | "package_id" | "sub_package_id" | "clock_in_at" | "clock_out_at" | "missed_clock_out"
>;

const REASON = { label: "Reason", name: "reason", required: true, maxLength: 300, hint: "The worker and HR see this." };

/** Adds a clocking, or changes everything that was clocked on one. */
export function RecordDialog({ record: r, day: firstDay, today, packages, subPackages, onClose }: Places & { record: EditedRecord | null; day: string; today: string; onClose: () => void }) {
  const id = useId();
  const { pending, run } = useAction();
  const [worker, setWorker] = useState<FoundWorker | null>(null);
  const [day, setDay] = useState(r?.attendance_date ?? firstDay);
  const [shift, setShift] = useState<Shift>(r?.shift ?? "Day");
  const [pkg, setPkg] = useState(r?.package_id ?? "");
  const [area, setArea] = useState(r?.sub_package_id ?? "");
  const [from, setFrom] = useState(r ? formatTime(r.clock_in_at) : "");
  const [to, setTo] = useState(r?.clock_out_at ? formatTime(r.clock_out_at) : "");
  const areas = subPackages.filter((s) => s.package_id === pkg && (s.is_active || s.id === r?.sub_package_id));
  const times = correctionTimes({ date: day, shift, from, to });
  const mayStayOpen = !r?.clock_out_at;
  const workerId = r?.worker_id ?? worker?.id;
  return (
    <FormDialog
      title={r ? "Change a clocking" : "Add a clocking"} submitLabel={r ? "Save changes" : "Add"} pending={pending} disabled={!workerId} onClose={onClose}
      description={r ? `${r.worker_name} (${r.worker_code}), ${formatDay(r.attendance_date)}. What was there before stays under Changes.` : "For someone who could not clock. It has no photo or location, so check with the site first."}
      onSubmit={(v) =>
        run(
          () => saveRecord({
            log: r?.id ?? null, worker: workerId!, day, shift, package_id: pkg, sub_package_id: area, from, to, reason: v.reason,
            seen: r ? { in: r.clock_in_at, out: r.clock_out_at } : null,
          }),
          r ? "Changed. The worker sees it in their app" : "Added. The worker is told", onClose,
        )
      }
    >
      {!r && <WorkerSearch chosen={worker} onChoose={setWorker} />}
      <div className="grid grid-cols-2 gap-4">
        <Field label="Day" type="date" required max={today} value={day} onChange={(e) => setDay(e.target.value)} />
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-shift`}>Shift</Label>
          <NativeSelect id={`${id}-shift`} value={shift} onChange={(e) => setShift(e.target.value as Shift)}><option>Day</option><option>Night</option></NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-package`}>Package</Label>
          <NativeSelect id={`${id}-package`} required value={pkg} onChange={(e) => { setPkg(e.target.value); setArea(""); }}>
            <option value="">Choose package</option>
            {packages.filter((x) => x.is_active || x.id === r?.package_id).map((x) => <option key={x.id} value={x.id}>{x.site ?? NO_SITE} &gt; {x.name}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-area`}>Sub-package</Label>
          <NativeSelect id={`${id}-area`} required value={area} disabled={!pkg} onChange={(e) => setArea(e.target.value)}>
            <option value="">{pkg ? "Choose area" : "Package first"}</option>
            {areas.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
        </div>
        <Field label="Clock in" type="time" required value={from} onChange={(e) => setFrom(e.target.value)} />
        <Field label="Clock out" type="time" required={!mayStayOpen} value={to} onChange={(e) => setTo(e.target.value)} />
      </div>
      <p role="status" className="text-muted-foreground">
        {times
          ? `${times.hours.toFixed(2)} hours${times.outDate === day ? "" : `, finishing on ${formatDay(times.outDate)}`}.`
          : mayStayOpen && (r?.missed_clock_out ? "Without a clock out it stays a missed clock-out." : "Leave the clock out empty while they are still at work.")}
      </p>
      <Field {...REASON} />
    </FormDialog>
  );
}

function WorkerSearch({ chosen, onChoose }: { chosen: FoundWorker | null; onChoose: (w: FoundWorker | null) => void }) {
  const [text, setText] = useState("");
  const [found, setFound] = useState<{ text: string; workers: FoundWorker[] | null } | null>(null);
  const q = text.trim();
  useEffect(() => {
    if (q.length < 2) return;
    let current = true;
    const timer = setTimeout(() => {
      findWorkers(q).then((workers) => current && setFound({ text: q, workers }), () => current && setFound({ text: q, workers: null }));
    }, 300);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [q]);
  if (chosen) {
    return (
      <div className="flex items-center justify-between gap-3 rounded-lg border px-3 py-2">
        <p><span className="font-medium">{chosen.full_name}</span> <span className="text-muted-foreground">{chosen.worker_code}{chosen.trade && `, ${chosen.trade}`}</span></p>
        <Button type="button" variant="outline" size="sm" onClick={() => onChoose(null)}>Change</Button>
      </div>
    );
  }
  const workers = q.length >= 2 && found?.text === q ? found.workers : undefined;
  return (
    <div className="space-y-2">
      <Field label="Worker" type="search" placeholder="Find name or ID" autoFocus value={text} onChange={(e) => setText(e.target.value)} />
      {workers !== undefined && (
        <ul aria-label="Workers found" className="max-h-44 overflow-y-auto rounded-lg border">
          {workers === null && <li className="p-3 text-destructive">Could not search. Try again.</li>}
          {workers?.length === 0 && <li className="p-3 text-muted-foreground">Nobody matches.</li>}
          {workers?.map((w) => (
            <li key={w.id}>
              <button type="button" className="flex min-h-10 w-full items-center gap-2.5 px-3 text-left hover:bg-muted focus-visible:bg-muted" onClick={() => onChoose(w)}>
                <Search aria-hidden className="size-4 shrink-0 text-muted-foreground" />
                <span>{w.full_name} <span className="text-muted-foreground">{w.worker_code}{w.trade && `, ${w.trade}`}</span></span>
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export function DeleteRecordDialog({ record: r, onClose }: { record: EditedRecord; onClose: () => void }) {
  const { pending, run } = useAction();
  return (
    <FormDialog
      title="Delete this clocking?" submitLabel="Delete" destructive pending={pending} pendingLabel="Deleting…" onClose={onClose}
      description={`${r.worker_name} (${r.worker_code}), ${formatDay(r.attendance_date)}, ${formatTime(r.clock_in_at)} to ${r.clock_out_at ? formatTime(r.clock_out_at) : "no clock out"}. Its hours leave the timecard. It stays under Changes, where it can be brought back.`}
      onSubmit={(v) =>
        run(
          () => deleteRecord({ log: r.id, worker: r.worker_id, day: r.attendance_date, reason: v.reason, seen: { in: r.clock_in_at, out: r.clock_out_at } }),
          "Deleted. The worker sees it in their app", onClose,
        )
      }
    >
      <Field {...REASON} autoFocus />
    </FormDialog>
  );
}

export function BringBackDialog({ change: c, onClose }: { change: AttendanceChangeRow; onClose: () => void }) {
  const { pending, run } = useAction();
  return (
    <FormDialog
      title="Bring this clocking back?" submitLabel="Bring back" pending={pending} onClose={onClose}
      description={`${c.worker_name} (${c.worker_code}), ${formatDay(c.day)}. It returns with its photos and location, and its hours count again.`}
      onSubmit={(v) => run(() => bringBackRecord(c.id, v.reason), "It is back. The worker sees it in their app", onClose)}
    >
      <Field {...REASON} autoFocus />
    </FormDialog>
  );
}
