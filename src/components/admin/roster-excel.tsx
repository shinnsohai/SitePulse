"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { toast } from "sonner";
import type { RosterWorker } from "@/app/admin/(dashboard)/roster/page";
import { recordExport } from "@/app/admin/log-actions";
import { loadRosterGrid, saveRosterDays } from "@/app/admin/roster-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { Radios } from "@/components/admin/roster-manager";
import { addDays, formatDay } from "@/lib/dates";
import { codeTable, comparePlan, type PlanChange, type PlanLists, planTable, planWarnings, readPlan, warningRange, withChanges, type WorkerDays } from "@/lib/roster-plan";
import { excelSheets, readSheets, saveFile } from "@/lib/table-file";

const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;
/** Days in one question or one save, so that none takes long. */
const LOAD_DAYS = 31;
const SAVE_DAYS = 500;

/** The roster between two days, or what went wrong. */
export async function loadGrid(from: string, to: string): Promise<Record<string, WorkerDays> | string> {
  const parts: [string, string][] = [];
  for (let d = from; d <= to; d = addDays(d, LOAD_DAYS)) parts.push([d, addDays(d, LOAD_DAYS - 1) < to ? addDays(d, LOAD_DAYS - 1) : to]);
  try {
    const grid: Record<string, WorkerDays> = {};
    for (const [a, b] of parts) {
      const result = await loadRosterGrid(a, b);
      if (!result.ok) return result.error;
      for (const [worker, days] of Object.entries(result.data)) grid[worker] = { ...grid[worker], ...days };
    }
    return grid;
  } catch {
    return "Could not reach the server. Try again.";
  }
}

type ExportProps = { workers: RosterWorker[]; everyone: RosterWorker[]; lists: PlanLists; from: string; to: string; onClose: () => void };
export function ExportDialog({ workers, everyone, lists, from, to, onClose }: ExportProps) {
  const [pending, setPending] = useState(false);
  const [first, setFirst] = useState(from);
  const [who, setWho] = useState("shown");
  return (
    <FormDialog
      title="Excel file of the roster" submitLabel="Save file" pendingLabel="Making the file…" pending={pending} onClose={onClose}
      description="One row for each worker and one column for each day. Change the codes in Excel, and upload the same file again. The second sheet lists the codes."
      onSubmit={async (v) => {
        const list = who === "shown" ? workers : everyone;
        setPending(true);
        const grid = await loadGrid(v.from, v.to);
        if (typeof grid === "string") {
          toast.error(grid);
          return setPending(false);
        }
        const days: string[] = [];
        for (let d = v.from; d <= v.to; d = addDays(d, 1)) days.push(d);
        const name = `roster-${v.from}-to-${v.to}.xlsx`;
        try {
          const blob = await excelSheets([{ sheet: "Roster", data: planTable(list, grid, days, lists) }, { sheet: "Codes", data: codeTable(lists) }]);
          const logged = await recordExport(name, list.length);
          if (!logged.ok) toast.error(logged.error);
          else {
            saveFile(blob, name);
            onClose();
          }
        } catch {
          toast.error("The file could not be made. Try again.");
        }
        setPending(false);
      }}
    >
      <div className="grid grid-cols-2 gap-4">
        <Field label="From" name="from" type="date" required value={first} onChange={(e) => setFirst(e.target.value)} />
        <Field label="To" name="to" type="date" required min={first} max={first ? addDays(first, 92) : undefined} defaultValue={to} hint="Up to 3 months" />
      </div>
      {workers.length !== everyone.length && <Radios label="Workers" name="who" choices={[{ value: "shown", label: `Those who match the filters (${workers.length})` }, { value: "all", label: `Everyone (${everyone.length})` }]} value={who} onChange={setWho} />}
    </FormDialog>
  );
}

type Found = { errors: string[]; changes: PlanChange[]; warnings: { name: string; texts: string[] }[] };
export function UploadDialog({ workers, lists, today, last, onClose }: { workers: RosterWorker[]; lists: PlanLists; today: string; last: string; onClose: () => void }) {
  const router = useRouter();
  const [state, setState] = useState<Found | "reading" | string | null>(null);
  const [saving, setSaving] = useState<number | null>(null);
  const found = typeof state === "object" ? state : null;

  async function read(file: File): Promise<Found | string> {
    const sheets = await readSheets(file).catch(() => null);
    if (!sheets) return "This file cannot be read. Save it in Excel as an Excel Workbook (.xlsx), and choose it again.";
    const plan = readPlan(sheets[0]?.data ?? [], workers, today, last);
    if (plan.cells.length === 0) return { errors: plan.errors, changes: [], warnings: [] };
    const around = warningRange(plan.from, plan.to);
    const grid = await loadGrid(around.from, around.to);
    if (typeof grid === "string") return grid;
    const { changes, errors } = comparePlan(plan, grid, lists);
    const after = withChanges(grid, changes.map((c) => c.save));
    const warnings = [...new Map(changes.map((c) => [c.worker.id, c.worker])).values()].flatMap((w) => {
      const texts = planWarnings(after[w.id] ?? {}, lists.shifts, plan.from, plan.to).map((x) => x.text);
      return texts.length > 0 ? [{ name: `${w.worker_code} ${w.full_name}`, texts }] : [];
    });
    return { errors: [...plan.errors, ...errors], changes, warnings };
  }

  async function save(changes: PlanChange[]) {
    for (let i = 0; i < changes.length; i += SAVE_DAYS) {
      setSaving(i);
      const result = await saveRosterDays(changes.slice(i, i + SAVE_DAYS).map((c) => c.save)).catch(() => ({ ok: false as const, error: "Could not reach the server." }));
      if (!result.ok) {
        setSaving(null);
        setState(null);
        toast.error(i === 0 ? `Nothing was saved. ${result.error}` : `${i} of ${changes.length} days were saved. ${result.error} Choose the file again to save the rest.`);
        return;
      }
    }
    toast.success(`${changes.length} ${changes.length === 1 ? "day" : "days"} changed. Publish to tell the workers.`);
    router.refresh();
    onClose();
  }

  const ready = found !== null && found.errors.length === 0 && found.changes.length > 0;
  const touched = new Set(found?.changes.map((c) => c.worker.id)).size;
  return (
    <FormDialog
      wide title="Upload an Excel roster" submitLabel={ready ? "Save these changes" : "Save"} disabled={!ready} pending={saving !== null} onClose={onClose}
      pendingLabel={saving ? `Saving, ${saving} done…` : "Saving…"}
      description="Only the days in the file change. Empty cells change nothing, and days that are over are left out. You see every change before it is saved."
      onSubmit={() => found && ready && void save(found.changes)}
    >
      <Field
        label="Excel file" type="file" accept=".xlsx" disabled={saving !== null} hint="Start from the file that the button Excel file makes."
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          if (!file) return setState(null);
          setState("reading");
          setState(await read(file));
        }}
      />
      {state === "reading" && <p role="status" className="text-muted-foreground">Reading the file…</p>}
      {typeof state === "string" && state !== "reading" && <p role="alert" className="rounded-lg border border-destructive p-3">{state}</p>}
      {found && found.errors.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive p-3 text-sm">
          <p className="font-semibold">{found.errors.length} {found.errors.length === 1 ? "mistake" : "mistakes"} to correct. Nothing is saved until the file has none.</p>
          <ul className="mt-1 max-h-60 list-disc space-y-1 overflow-y-auto pl-5">{found.errors.slice(0, 100).map((e) => <li key={e}>{e}</li>)}</ul>
        </div>
      )}
      {found && found.errors.length === 0 && (
        <div role="status" className="rounded-lg border p-3 text-sm">
          <p className="font-semibold">{found.changes.length === 0 ? "This file changes nothing." : `This will change ${found.changes.length} ${found.changes.length === 1 ? "day" : "days"} of ${people(touched)}`}</p>
          <ul className="mt-2 max-h-60 divide-y overflow-y-auto">
            {found.changes.slice(0, 300).map((c) => (
              <li key={`${c.worker.id} ${c.day}`} className="flex flex-wrap gap-x-3 py-1.5">
                <span className="font-medium">{c.worker.worker_code} {c.worker.full_name}</span><span>{formatDay(c.day)}</span><span>{c.from || "nothing"} → {c.to || "nothing"}</span>
              </li>
            ))}
          </ul>
          {found.changes.length > 300 && <p className="mt-2 text-muted-foreground">And {found.changes.length - 300} more days.</p>}
        </div>
      )}
      {found && found.errors.length === 0 && found.warnings.length > 0 && (
        <div className="rounded-lg border p-3 text-sm">
          <p className="font-semibold text-destructive">Hour limits to check for {people(found.warnings.length)}. You can still save.</p>
          <ul className="mt-1 max-h-48 space-y-1 overflow-y-auto">{found.warnings.map((w) => <li key={w.name}><span className="font-medium">{w.name}:</span> {w.texts.join(". ")}</li>)}</ul>
        </div>
      )}
    </FormDialog>
  );
}
