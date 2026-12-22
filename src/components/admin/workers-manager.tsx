"use client";

import { Pencil, Plus, ScanFace, Upload, Wrench } from "lucide-react";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createWorker, importWorkers, resetFace, saveTrade, setWorkerActive, updateWorker } from "@/app/admin/actions";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { TradeField, TradesDialog } from "@/components/admin/trades";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ActionResult } from "@/lib/action-result";
import type { Trade } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import { type ParsedWorkers, parseWorkerCsv, WORKER_CSV_TEMPLATE } from "@/lib/worker-csv";

type WorkerRow = {
  id: string;
  worker_code: string;
  full_name: string;
  trade: string | null;
  is_active: boolean;
  enrolled_at: string | null;
};
type DialogState = { name: "add" | "trades" } | { name: "import" } | { name: "edit" | "reset"; worker: WorkerRow } | null;

const SHOW_STEP = 100;
const FILTERS = {
  all: () => true,
  enrolled: (w: WorkerRow) => w.enrolled_at !== null,
  pending: (w: WorkerRow) => w.enrolled_at === null,
  inactive: (w: WorkerRow) => !w.is_active,
};
const pinField = { name: "pin", inputMode: "numeric", pattern: "[0-9]{4,8}", maxLength: 8 } as const;

/** Saves a trade typed into the form first, then the worker who has it. */
async function withTrade(v: Record<string, string>, save: (trade: string) => Promise<ActionResult>) {
  if (v.new_trade === undefined) return save(v.trade);
  const added = await saveTrade(null, v.new_trade);
  return added.ok ? save(v.new_trade) : added;
}

export function WorkersManager({ workers, trades }: { workers: WorkerRow[]; trades: Trade[] }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>("all");
  const [limit, setLimit] = useState(SHOW_STEP);
  const close = () => setOpen(null);

  const term = search.trim().toLowerCase();
  const found = workers.filter(
    (w) =>
      FILTERS[filter](w) &&
      [w.worker_code, w.full_name, w.trade ?? ""].some((value) => value.toLowerCase().includes(term)),
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Workers</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOpen({ name: "trades" })}>
            <Wrench aria-hidden /> Trades
          </Button>
          <Button variant="outline" onClick={() => setOpen({ name: "import" })}>
            <Upload aria-hidden /> Import CSV
          </Button>
          <Button onClick={() => setOpen({ name: "add" })}>
            <Plus aria-hidden /> Add worker
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap gap-3">
        <Input
          type="search"
          aria-label="Search workers"
          placeholder="Search ID, name or trade"
          className="max-w-xs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <NativeSelect
          aria-label="Show"
          className="w-48"
          value={filter}
          onChange={(e) => setFilter(e.target.value as keyof typeof FILTERS)}
        >
          <option value="all">All workers</option>
          <option value="enrolled">Face enrolled</option>
          <option value="pending">Face pending</option>
          <option value="inactive">Inactive</option>
        </NativeSelect>
      </div>

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Worker ID</TableHead>
              <TableHead>Full name</TableHead>
              <TableHead>Trade</TableHead>
              <TableHead>Face enrolment</TableHead>
              <TableHead>Active</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-base text-muted-foreground">
                  {workers.length === 0 ? "No workers yet. Add one or import a CSV." : "No workers match."}
                </TableCell>
              </TableRow>
            )}
            {found.slice(0, limit).map((w) => (
              <TableRow key={w.id} className={w.is_active ? undefined : "text-muted-foreground"}>
                <TableCell className="font-mono font-medium">{w.worker_code}</TableCell>
                <TableCell>{w.full_name}</TableCell>
                <TableCell>{w.trade ?? "–"}</TableCell>
                <TableCell>
                  {w.enrolled_at ? (
                    <Badge
                      variant="outline"
                      className={GOOD}
                      title={formatDateTime(w.enrolled_at)}
                    >
                      Enrolled
                    </Badge>
                  ) : (
                    <Badge variant="outline">Pending</Badge>
                  )}
                </TableCell>
                <TableCell>
                  <Switch
                    aria-label={`${w.full_name} is active`}
                    checked={w.is_active}
                    disabled={pending}
                    onCheckedChange={(active) =>
                      run(
                        () => setWorkerActive(w.id, active),
                        active ? `${w.full_name} can sign in` : `${w.full_name} can no longer sign in`,
                      )
                    }
                  />
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-2">
                    {w.enrolled_at && (
                      <Button variant="outline" size="sm" onClick={() => setOpen({ name: "reset", worker: w })}>
                        <ScanFace aria-hidden /> Reset face
                      </Button>
                    )}
                    <Button variant="outline" size="sm" onClick={() => setOpen({ name: "edit", worker: w })}>
                      <Pencil aria-hidden /> Edit
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm">
          <p>
            Showing {Math.min(limit, found.length)} of {found.length}
          </p>
          {found.length > limit && (
            <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + SHOW_STEP)}>
              Show more
            </Button>
          )}
        </div>
      </div>

      {open?.name === "add" && (
        <FormDialog
          title="Add worker"
          submitLabel="Add worker"
          pending={pending}
          onClose={close}
          onSubmit={(v) =>
            run(
              () =>
                withTrade(v, (trade) =>
                  createWorker({ worker_code: v.worker_code, full_name: v.full_name, trade, pin: v.pin }),
                ),
              "Worker added",
              close,
            )
          }
        >
          <Field label="Worker ID" name="worker_code" required maxLength={40} hint="FIN or passport ending, or company pass ID" />
          <Field label="Full name" name="full_name" required maxLength={120} />
          <TradeField trades={trades} />
          <Field label="PIN" {...pinField} required hint="4 to 8 digits. You cannot view it again after saving." />
        </FormDialog>
      )}
      {open?.name === "edit" && (
        <FormDialog
          title={`Edit ${open.worker.worker_code}`}
          submitLabel="Save changes"
          pending={pending}
          onClose={close}
          onSubmit={(v) =>
            run(
              () => withTrade(v, (trade) => updateWorker(open.worker.id, { full_name: v.full_name, trade, pin: v.pin })),
              "Changes saved",
              close,
            )
          }
        >
          <Field label="Full name" name="full_name" required maxLength={120} defaultValue={open.worker.full_name} />
          <TradeField trades={trades} current={open.worker.trade ?? ""} />
          <Field label="New PIN" {...pinField} hint="Leave empty to keep the current PIN. A new PIN also unlocks the worker." />
        </FormDialog>
      )}
      {open?.name === "reset" && (
        <FormDialog
          title="Reset face enrolment?"
          description={`${open.worker.full_name}'s enrolled face will be removed, and they must scan again before they can clock in or out. Past attendance records keep the photo they were checked against.`}
          submitLabel="Reset face"
          destructive
          pending={pending}
          onClose={close}
          onSubmit={() => run(() => resetFace(open.worker.id), "Face enrolment reset", close)}
        />
      )}
      {open?.name === "trades" && <TradesDialog trades={trades} onClose={close} />}
      {open?.name === "import" && <ImportDialog trades={trades} onClose={close} />}
    </>
  );
}

const countWorkers = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;

function ImportDialog({ trades, onClose }: { trades: Trade[]; onClose: () => void }) {
  const [parsed, setParsed] = useState<ParsedWorkers | null>(null);
  const [pending, start] = useTransition();
  const BATCH = 50;
  const activeTrades = trades.filter((t) => t.is_active).map((t) => t.name);

  const submit = () => {
    if (!parsed?.rows.length) return void toast.error("Choose a CSV file with at least one valid row.");
    start(async () => {
      let added = 0;
      const skipped: string[] = [];
      try {
        for (let i = 0; i < parsed.rows.length; i += BATCH) {
          const result = await importWorkers(parsed.rows.slice(i, i + BATCH));
          if (!result.ok) {
            toast.error(`${result.error} Added before this: ${countWorkers(added)}.`);
            return;
          }
          added += result.data.added;
          skipped.push(...result.data.skipped);
        }
      } catch {
        toast.error(`Could not reach the server. Added before this: ${countWorkers(added)}.`);
        return;
      }
      toast.success(`${countWorkers(added)} added`, {
        description: skipped.length
          ? `${skipped.length} already existed and were not changed: ${skipped.slice(0, 5).join(", ")}${skipped.length > 5 ? "…" : ""}`
          : undefined,
      });
      onClose();
    });
  };

  return (
    <FormDialog
      title="Import workers"
      description={
        <>
          Use the columns Worker ID, Full Name, Trade and PIN. Each trade must already be in your trade list.{" "}
          <a
            download="workers-template.csv"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(WORKER_CSV_TEMPLATE)}`}
          >
            Download a template
          </a>
          . In Excel, format the PIN column as Text so leading zeros stay.
        </>
      }
      submitLabel={parsed?.rows.length ? `Import ${countWorkers(parsed.rows.length)}` : "Import"}
      pending={pending}
      onClose={onClose}
      onSubmit={submit}
    >
      <Field
        label="CSV file"
        type="file"
        accept=".csv,text/csv"
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          setParsed(file ? parseWorkerCsv(await file.text(), activeTrades) : null);
        }}
      />
      {parsed && parsed.errors.length > 0 && (
        <div role="alert" className="rounded-lg border border-destructive p-3">
          <p className="font-semibold">
            {parsed.errors.length} {parsed.errors.length === 1 ? "problem" : "problems"} found. These rows will be left out.
          </p>
          <ul className="mt-1 max-h-32 overflow-y-auto">
            {parsed.errors.slice(0, 50).map((error) => (
              <li key={error}>{error}</li>
            ))}
          </ul>
        </div>
      )}
    </FormDialog>
  );
}
