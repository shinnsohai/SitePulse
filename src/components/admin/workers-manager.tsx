"use client";

import { ListChecks, Pencil, Plus, ScanFace, Upload } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createWorker, importWorkers, resetFace, saveListItem, setWorkerActive, updateWorker } from "@/app/admin/actions";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { ChecklistField, type Lists, ListsDialog, TradeField } from "@/components/admin/lists";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ActionResult } from "@/lib/action-result";
import type { ListItem } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import type { WorkerInput } from "@/lib/validation";
import { type ParsedWorkers, parseWorkerCsv, WORKER_CSV_TEMPLATE } from "@/lib/worker-csv";
import { maskFin, missingDetails, type WorkerDetails } from "@/lib/worker-details";
import { cn } from "@/lib/utils";

type WorkerRow = WorkerDetails & {
  id: string;
  worker_code: string;
  full_name: string;
  trade: string | null;
  is_active: boolean;
  enrolled_at: string | null;
};
type DialogState = { name: "add" | "lists" } | { name: "import" } | { name: "edit" | "reset"; worker: WorkerRow } | null;

const SHOW_STEP = 100;
const FILTERS = {
  all: () => true,
  enrolled: (w: WorkerRow) => w.enrolled_at !== null,
  pending: (w: WorkerRow) => w.enrolled_at === null,
  noPpe: (w: WorkerRow) => w.is_active && w.ppe_issued.length === 0,
  incomplete: (w: WorkerRow) => missingDetails(w).length > 0,
  inactive: (w: WorkerRow) => !w.is_active,
};
const pinField = { name: "pin", inputMode: "numeric", pattern: "[0-9]{4,8}", maxLength: 8 } as const;

/** The form's fields as a worker, apart from the ID, PIN and trade. */
const detailsFrom = (v: Record<string, string>, form: FormData): Omit<WorkerInput, "worker_code" | "pin" | "trade"> => ({
  full_name: v.full_name,
  fin: v.fin,
  designation: v.designation,
  permit_list: v.permit_list,
  named_employer: v.named_employer,
  wp_no: v.wp_no,
  nationality: v.nationality,
  date_of_birth: v.date_of_birth,
  passport_no: v.passport_no,
  sites: form.getAll("sites").map(String),
});

/** Saves a trade typed into the form first, then the worker who has it. */
async function withTrade(v: Record<string, string>, save: (trade: string) => Promise<ActionResult>) {
  if (v.new_trade === undefined) return save(v.trade);
  const added = await saveListItem("trades", null, v.new_trade);
  return added.ok ? save(v.new_trade) : added;
}

export function WorkersManager({
  workers,
  lists,
  ppeTypes,
  initialFilter,
}: {
  workers: WorkerRow[];
  lists: Lists;
  ppeTypes: ListItem[];
  initialFilter: keyof typeof FILTERS;
}) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState<keyof typeof FILTERS>(initialFilter);
  const [limit, setLimit] = useState(SHOW_STEP);
  const close = () => setOpen(null);

  const term = search.trim().toLowerCase();
  const found = workers.filter(
    (w) =>
      FILTERS[filter](w) &&
      [w.worker_code, w.full_name, w.trade, w.fin, w.designation, w.named_employer, w.wp_no, w.passport_no, ...w.sites].some(
        (value) => value?.toLowerCase().includes(term),
      ),
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Workers</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOpen({ name: "lists" })}>
            <ListChecks aria-hidden /> Lists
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
          placeholder="Search ID, name, FIN, trade or site"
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
          <option value="noPpe">No PPE issued</option>
          <option value="incomplete">Details missing</option>
          <option value="inactive">Inactive</option>
        </NativeSelect>
      </div>

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Worker ID</TableHead>
              <TableHead>Full name</TableHead>
              <TableHead>FIN</TableHead>
              <TableHead>Trade / designation</TableHead>
              <TableHead>Named employer</TableHead>
              <TableHead>Site</TableHead>
              <TableHead>Face enrolment</TableHead>
              <TableHead>Active</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.length === 0 && (
              <TableRow>
                <TableCell colSpan={9} className="h-32 text-center text-base text-muted-foreground">
                  {workers.length === 0 ? "No workers yet. Add one or import a CSV." : "No workers match."}
                </TableCell>
              </TableRow>
            )}
            {found.slice(0, limit).map((w) => (
              <TableRow key={w.id} className={w.is_active ? undefined : "text-muted-foreground"}>
                <TableCell className="font-mono font-medium">{w.worker_code}</TableCell>
                <TableCell>
                  {w.full_name}
                  <MissingNote missing={missingDetails(w)} />
                </TableCell>
                <TableCell className="font-mono">{w.fin ? maskFin(w.fin) : "–"}</TableCell>
                <TableCell>
                  {w.trade ?? "–"}
                  {w.designation && <p className="text-xs text-muted-foreground">{w.designation}</p>}
                </TableCell>
                <TableCell>{w.named_employer ?? "–"}</TableCell>
                <TableCell className="max-w-48 whitespace-normal">{w.sites.join(", ") || "–"}</TableCell>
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
                    <Link
                      href={`/admin/ppe?q=${encodeURIComponent(w.worker_code)}`}
                      aria-label={`PPE of ${w.full_name}`}
                      className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                    >
                      PPE ({w.ppe_issued.length})
                    </Link>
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
          wide
          onSubmit={(v, form) =>
            run(
              () =>
                withTrade(v, (trade) =>
                  createWorker({ ...detailsFrom(v, form), worker_code: v.worker_code, trade, pin: v.pin }),
                ),
              "Worker added",
              close,
            )
          }
        >
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <Field label="Worker ID" name="worker_code" required maxLength={40} hint="For signing in, such as a company pass ID" />
            <Field label="PIN" {...pinField} required hint="4 to 8 digits. You cannot view it again after saving." />
            <DetailFields lists={lists} />
          </div>
        </FormDialog>
      )}
      {open?.name === "edit" && (
        <FormDialog
          title={`Edit ${open.worker.worker_code}`}
          submitLabel="Save changes"
          pending={pending}
          onClose={close}
          wide
          onSubmit={(v, form) =>
            run(
              () => withTrade(v, (trade) => updateWorker(open.worker.id, { ...detailsFrom(v, form), trade, pin: v.pin })),
              "Changes saved",
              close,
            )
          }
        >
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <DetailFields lists={lists} worker={open.worker} />
            <Field label="New PIN" {...pinField} hint="Leave empty to keep the current PIN. A new PIN also unlocks the worker." />
          </div>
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
      {open?.name === "lists" && <ListsDialog lists={lists} onClose={close} />}
      {open?.name === "import" && <ImportDialog lists={lists} ppeTypes={ppeTypes} onClose={close} />}
    </>
  );
}

function MissingNote({ missing }: { missing: string[] }) {
  if (missing.length === 0) return null;
  return (
    <p className="text-xs text-muted-foreground" title={`Missing: ${missing.join(", ")}`}>
      {missing.length} {missing.length === 1 ? "detail" : "details"} missing
    </p>
  );
}

function DetailFields({ lists, worker: w }: { lists: Lists; worker?: WorkerRow }) {
  return (
    <>
      <Field label="Worker name" name="full_name" required maxLength={120} defaultValue={w?.full_name} />
      <Field label="FIN" name="fin" required maxLength={9} placeholder="G1234567X" defaultValue={w?.fin ?? ""} />
      <TradeField trades={lists.trades} current={w?.trade ?? ""} />
      <Field label="Designation" name="designation" maxLength={80} defaultValue={w?.designation ?? ""} />
      <Field label="Named employer" name="named_employer" maxLength={120} defaultValue={w?.named_employer ?? ""} />
      <Field label="Permit list" name="permit_list" maxLength={120} defaultValue={w?.permit_list ?? ""} />
      <Field label="WP No" name="wp_no" maxLength={20} defaultValue={w?.wp_no ?? ""} />
      <Field label="Passport No" name="passport_no" maxLength={20} defaultValue={w?.passport_no ?? ""} />
      <Field label="Nationality" name="nationality" maxLength={80} defaultValue={w?.nationality ?? ""} />
      <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={w?.date_of_birth ?? ""} />
      <ChecklistField label="Site" name="sites" items={lists.sites} current={w?.sites} />
      <div className="space-y-1 rounded-lg border p-3 text-sm">
        <p className="font-medium">PPE issued</p>
        <p>{w?.ppe_issued.join(", ") || "None yet"}</p>
        <p className="text-muted-foreground">Issue items on the PPE page, with a date and photo.</p>
      </div>
    </>
  );
}

const countWorkers = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;

function ImportDialog({ lists, ppeTypes, onClose }: { lists: Lists; ppeTypes: ListItem[]; onClose: () => void }) {
  const [parsed, setParsed] = useState<ParsedWorkers | null>(null);
  const [pending, start] = useTransition();
  const BATCH = 50;
  const active = (items: Lists["trades"]) => items.filter((i) => i.is_active).map((i) => i.name);
  const known = { trades: active(lists.trades), sites: active(lists.sites), ppe: active(ppeTypes) };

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
          Worker ID, FIN, Worker Name, Trade and PIN are needed; the other columns can be left empty. Trades, sites and PPE
          types must already be set up. Imported PPE has no issue date until you add one. Separate several sites or PPE items with a semicolon.{" "}
          <a
            download="workers-template.csv"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(WORKER_CSV_TEMPLATE)}`}
          >
            Download a template
          </a>
          . In Excel, format the PIN and WP No columns as Text so leading zeros stay.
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
          setParsed(file ? parseWorkerCsv(await file.text(), known) : null);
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
