"use client";

import { ListChecks, Pencil, Plus, ScanFace, Upload } from "lucide-react";
import Link from "next/link";
import { useState, useTransition } from "react";
import { toast } from "sonner";
import { createWorker, importWorkers, resetFace, saveListItem, setWorkerActive, updateWorker } from "@/app/admin/actions";
import { GOOD } from "@/components/admin/badge-tones";
import { ExportMenu } from "@/components/admin/export-menu";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { ChecklistField, type Lists, ListsDialog, TradeField } from "@/components/admin/lists";
import { INLINE, MultiSelect } from "@/components/admin/multi-select";
import { useAction } from "@/components/admin/use-action";
import { Face, WorkerPanel } from "@/components/admin/worker-panel";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ActionResult } from "@/lib/action-result";
import type { ListItem, Package, PpeSubItem } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import type { WorkerInput } from "@/lib/validation";
import { exportTable, type ParsedWorkers, parseWorkerCsv, workerTemplate } from "@/lib/worker-csv";
import { maskFin, missingDetails, type WorkerDetails } from "@/lib/worker-details";
import { cn } from "@/lib/utils";

type WorkerRow = WorkerDetails & {
  id: string;
  worker_code: string;
  full_name: string;
  trade: string | null;
  is_active: boolean;
  enrolled_at: string | null;
  packages: string[];
  /** A link to the registered face. */
  face: string | null;
  ppe: { item: string; sub: string | null }[];
};
type PackageItem = Pick<Package, "id" | "code" | "name" | "is_active">;
type PpeTypes = { items: ListItem[]; subItems: PpeSubItem[] };
type DialogState = { name: "add" | "lists" | "import" } | { name: "view" | "edit" | "reset"; worker: WorkerRow } | null;

const SHOW_STEP = 100;
const FILTERS: Record<string, { label: string; test: (w: WorkerRow) => boolean }> = {
  enrolled: { label: "Face enrolled", test: (w) => w.enrolled_at !== null },
  pending: { label: "Face pending", test: (w) => w.enrolled_at === null },
  noPpe: { label: "No PPE issued", test: (w) => w.is_active && w.ppe_issued.length === 0 },
  incomplete: { label: "Details missing", test: (w) => missingDetails(w).length > 0 },
  inactive: { label: "Inactive", test: (w) => !w.is_active },
};
const pinField = { name: "pin", inputMode: "numeric", pattern: "[0-9]{4,8}", maxLength: 8 } as const;

/** The form's fields as a worker, apart from the ID, PIN and trade. */
const detailsFrom = (v: Record<string, string>, form: FormData): Omit<WorkerInput, "worker_code" | "pin" | "trade"> => ({
  full_name: v.full_name,
  fin: v.fin,
  permits: form.getAll("permits").map(String),
  named_employer: v.named_employer,
  wp_no: v.wp_no,
  nationality: v.nationality,
  date_of_birth: v.date_of_birth,
  passport_no: v.passport_no,
  sites: form.getAll("sites").map(String),
  packages: form.getAll("packages").map(String),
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
  packages,
  ppeTypes,
  initialFilter,
}: {
  workers: WorkerRow[];
  lists: Lists;
  packages: PackageItem[];
  ppeTypes: PpeTypes;
  initialFilter: string[];
}) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState("");
  const [filter, setFilter] = useState(initialFilter);
  const [limit, setLimit] = useState(SHOW_STEP);
  const close = () => setOpen(null);

  const term = search.trim().toLowerCase();
  const found = workers.filter(
    (w) =>
      (filter.length === 0 || filter.some((key) => FILTERS[key].test(w))) &&
      [w.worker_code, w.full_name, w.trade, w.fin, w.named_employer, w.wp_no, w.passport_no, ...w.sites, ...w.permits].some(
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
          <ExportMenu
            name="workers"
            count={found.length}
            rows={() => {
              const known = knownNames(lists, packages, ppeTypes);
              // A switched-off package or PPE type keeps its column while a worker has it.
              return exportTable(found, {
                packages: known.packages.filter((p) => p.is_active || found.some((w) => w.packages.includes(p.code))),
                ppe: known.ppe.filter((t) => t.is_active || found.some((w) => w.ppe.some((x) => x.item === t.name))),
              });
            }}
          />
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
        <MultiSelect
          label="Show" all="All workers" className={INLINE}
          options={Object.entries(FILTERS).map(([value, f]) => ({ value, label: f.label }))}
          value={filter} onChange={setFilter}
        />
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
                  <div className="flex items-center gap-3">
                    <Face src={w.face} name={w.full_name} className="size-10" />
                    <div>
                      <button
                        type="button"
                        className="rounded text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring"
                        onClick={() => setOpen({ name: "view", worker: w })}
                      >
                        {w.full_name}
                      </button>
                      <MissingNote missing={missingDetails(w)} />
                    </div>
                  </div>
                </TableCell>
                <TableCell className="font-mono">{w.fin ? maskFin(w.fin) : "–"}</TableCell>
                <TableCell>{w.trade ?? "–"}</TableCell>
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

      {open?.name === "view" && (
        <WorkerPanel worker={open.worker} onClose={close} onEdit={() => setOpen({ name: "edit", worker: open.worker })} />
      )}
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
            <DetailFields lists={lists} packages={packages} />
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
            <DetailFields lists={lists} packages={packages} worker={open.worker} />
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
      {open?.name === "import" && (
        <ImportDialog
          lists={lists}
          packages={packages}
          ppeTypes={ppeTypes}
          existing={new Set(workers.map((w) => w.worker_code))}
          onClose={close}
        />
      )}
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

function DetailFields({ lists, packages, worker: w }: { lists: Lists; packages: PackageItem[]; worker?: WorkerRow }) {
  return (
    <>
      <Field label="Worker name" name="full_name" required maxLength={120} defaultValue={w?.full_name} />
      <Field label="FIN" name="fin" required maxLength={9} placeholder="G1234567X" defaultValue={w?.fin ?? ""} />
      <TradeField trades={lists.trades} current={w?.trade ?? ""} />
      <Field label="Named employer" name="named_employer" maxLength={120} defaultValue={w?.named_employer ?? ""} />
      <Field label="WP No" name="wp_no" maxLength={20} defaultValue={w?.wp_no ?? ""} />
      <Field label="Passport No" name="passport_no" maxLength={20} defaultValue={w?.passport_no ?? ""} />
      <Field label="Nationality" name="nationality" maxLength={80} defaultValue={w?.nationality ?? ""} />
      <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={w?.date_of_birth ?? ""} />
      <ChecklistField label="Permit list" name="permits" items={lists.permits} current={w?.permits} />
      <ChecklistField label="Site" name="sites" items={lists.sites} current={w?.sites} />
      <ChecklistField
        label="Packages"
        name="packages"
        items={packages.map((p) => ({ ...p, value: p.code }))}
        current={w?.packages}
      />
      <div className="space-y-1 rounded-lg border p-3 text-sm">
        <p className="font-medium">PPE issued</p>
        <p>{w?.ppe_issued.join(", ") || "None yet"}</p>
        <p className="text-muted-foreground">Issue items on the PPE page, with a date and photos.</p>
      </div>
    </>
  );
}

/** Everything that is set up, with switched-off entries, since some workers may still have them. */
function knownNames(lists: Lists, packages: PackageItem[], ppeTypes: PpeTypes) {
  const names = (items: ListItem[]) => items.map((i) => i.name);
  return {
    trades: names(lists.trades),
    sites: names(lists.sites),
    permits: names(lists.permits),
    packages,
    ppe: ppeTypes.items.map((type) => ({
      name: type.name,
      is_active: type.is_active,
      subs: names(ppeTypes.subItems.filter((s) => s.ppe_item_id === type.id)),
    })),
  };
}

type ImportProps = {
  lists: Lists;
  packages: PackageItem[];
  ppeTypes: PpeTypes;
  /** Worker IDs that are already in the list. */
  existing: ReadonlySet<string>;
  onClose: () => void;
};

function ImportDialog({ lists, packages, ppeTypes, existing, onClose }: ImportProps) {
  const [parsed, setParsed] = useState<ParsedWorkers | null>(null);
  const [pending, start] = useTransition();
  const BATCH = 50;
  const known = knownNames(lists, packages, ppeTypes);
  const template = () => {
    const on = <T extends { is_active: boolean }>(items: T[]) => items.filter((i) => i.is_active);
    return workerTemplate({
      ...known,
      trades: on(lists.trades).map((t) => t.name),
      sites: on(lists.sites).map((s) => s.name),
      packages: on(packages),
      ppe: on(known.ppe),
    });
  };
  const updates = parsed?.rows.filter((r) => existing.has(r.worker_code.toUpperCase())).length ?? 0;
  const additions = (parsed?.rows.length ?? 0) - updates;
  const summary = (added: number, updated: number) =>
    [added > 0 && `${added} added`, updated > 0 && `${updated} updated`].filter(Boolean).join(", ") || "Nothing changed";

  const submit = () => {
    if (!parsed?.rows.length) return void toast.error("Choose a CSV file with at least one valid row.");
    start(async () => {
      let added = 0;
      let updated = 0;
      const problems: string[] = [];
      try {
        for (let i = 0; i < parsed.rows.length; i += BATCH) {
          const result = await importWorkers(parsed.rows.slice(i, i + BATCH));
          if (!result.ok) return void toast.error(`${result.error} Before this: ${summary(added, updated)}.`);
          added += result.data.added;
          updated += result.data.updated;
          problems.push(...result.data.problems);
        }
      } catch {
        return void toast.error(`Could not reach the server. Before this: ${summary(added, updated)}.`);
      }
      if (problems.length > 0) {
        toast.warning(summary(added, updated), {
          description: `${problems.slice(0, 3).join(" ")}${problems.length > 3 ? ` And ${problems.length - 3} more.` : ""}`,
          duration: 20_000,
        });
      } else toast.success(summary(added, updated));
      onClose();
    });
  };

  return (
    <FormDialog
      title="Import workers"
      description={
        <>
          <a
            download="workers-template.csv"
            href={`data:text/csv;charset=utf-8,${encodeURIComponent(template())}`}
          >
            Download the template
          </a>
          . It has a column for each of your current packages and PPE types. For a package write Yes. For PPE write the
          sub-category, or Yes if there is none. Separate several entries with a semicolon. New workers need a Worker ID,
          FIN, name, trade and PIN. If the Worker ID already exists, only the filled cells change. In Excel, format the
          PIN and WP No columns as Text so leading zeros stay.
        </>
      }
      submitLabel={
        [additions > 0 && `Add ${additions}`, updates > 0 && `${additions ? "update" : "Update"} ${updates}`].filter(Boolean).join(", ") || "Import"
      }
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
          setParsed(file ? parseWorkerCsv(await file.text(), known, existing) : null);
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
