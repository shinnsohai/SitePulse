"use client";

import { ChevronDown, KeyRound, ListChecks, Pencil, Plus, ScanFace, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { Fragment, type ReactNode, useState, useTransition } from "react";
import { toast } from "sonner";
import { createWorker, importWorkers, resetFace, saveListItem, setWorkerActive, updateWorker } from "@/app/admin/actions";
import { CompanyFilter, useAccess } from "@/components/admin/access";
import { GOOD } from "@/components/admin/badge-tones";
import { ExpandAll } from "@/components/admin/expand-all";
import { ExportMenu } from "@/components/admin/export-menu";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { type Lists, ListsDialog, PermitsField, TradeField } from "@/components/admin/lists";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { ScopeField, type ScopePackage, type ScopeSubPackage } from "@/components/admin/scope-field";
import { CompanyFields } from "@/components/admin/company-fields";
import { DeleteWorkerDialog, IdFields, ResetPinDialog } from "@/components/admin/worker-account";
import { useAction } from "@/components/admin/use-action";
import { Face, WorkerPanel } from "@/components/admin/worker-panel";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Switch } from "@/components/ui/switch";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { ActionResult } from "@/lib/action-result";
import type { ListItem, PpeSubItem } from "@/lib/database.types";
import { ofCompanies } from "@/lib/companies";
import { formatDateTime } from "@/lib/dates";
import { WARN_DAYS } from "@/lib/expiry";
import { finLooksWrong } from "@/lib/fin";
import type { WorkerInput } from "@/lib/validation";
import { exportTable, type ParsedWorkers, parseWorkerCsv, workerTemplate } from "@/lib/worker-csv";
import type { WorkerDetails } from "@/lib/worker-details";
import { groupWorkers, NOT_ASSIGNED, type ScopeChoice, scopeOptions, workerSites, workTree } from "@/lib/work-scope";
import { NO_TRADE } from "@/lib/attendance-report";
import { cn } from "@/lib/utils";

type WorkerRow = WorkerDetails & {
  id: string;
  worker_code: string;
  full_name: string;
  trade: string | null;
  is_active: boolean;
  enrolled_at: string | null;
  packages: string[];
  sub_packages: string[];
  /** Names of the details not filled in yet. */
  missing: string[];
  wp_expires_on: string | null;
  permit_expiry: Record<string, string>;
  /** Something has expired, or will within the warning time. */
  expiring: boolean;
  /** Nobody recorded the expiry of a certificate or the work permit. */
  undated: boolean;
  /** A link to the registered face. */
  face: string | null;
  ppe: { item: string; sub: string | null }[];
  failed_attempts: number;
  locked_until: string | null;
  /** They have not chosen their own PIN since an admin gave them one. */
  must_change_pin: boolean;
};
type PpeTypes = { items: ListItem[]; subItems: PpeSubItem[] };
type DialogState = { name: "add" | "lists" | "import" } | { name: "view" | "edit" | "reset" | "pin" | "delete"; worker: WorkerRow } | null;

const SHOW_STEP = 100;
/** Stays in view when a narrow window makes the table scroll sideways. */
const ACTIONS = "sm:sticky sm:right-0 sm:border-l sm:bg-card";

const FILTERS: Record<string, { label: string; test: (w: WorkerRow) => boolean }> = {
  enrolled: { label: "Face enrolled", test: (w) => w.enrolled_at !== null },
  pending: { label: "Face pending", test: (w) => w.enrolled_at === null },
  noPpe: { label: "No PPE issued", test: (w) => w.is_active && w.ppe_issued.length === 0 },
  incomplete: { label: "Details missing", test: (w) => w.missing.length > 0 },
  expiring: { label: `Expired or expiring in ${WARN_DAYS} days`, test: (w) => w.is_active && w.expiring },
  undated: { label: "Expiry not recorded", test: (w) => w.is_active && w.undated },
  fin: { label: "FIN may be mistyped", test: (w) => finLooksWrong(w.fin) },
  active: { label: "Active", test: (w) => w.is_active },
  inactive: { label: "Inactive", test: (w) => !w.is_active },
};
const pinField = { name: "pin", inputMode: "numeric", pattern: "[0-9]{4,8}", maxLength: 8 } as const;

/** The form's fields as a worker, apart from the PIN and trade. */
const detailsFrom = (v: Record<string, string>, form: FormData): Omit<WorkerInput, "pin" | "trade"> => ({
  worker_code: v.worker_code,
  full_name: v.full_name,
  fin: v.fin,
  permits: form.getAll("permits").map(String),
  named_employer: v.named_employer,
  payout_company: v.payout_company,
  wp_no: v.wp_no,
  wp_expires_on: v.wp_expires_on,
  permit_expiry: Object.fromEntries(form.getAll("permits").map((name) => [String(name), String(form.get(`expiry:${name}`) ?? "")])),
  nationality: v.nationality,
  date_of_birth: v.date_of_birth,
  passport_no: v.passport_no,
  sites: form.getAll("sites").map(String),
  packages: form.getAll("packages").map(String),
  sub_packages: form.getAll("sub_packages").map(String),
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
  companies,
  packages,
  subPackages,
  ppeTypes,
  initial,
  today,
}: {
  workers: WorkerRow[];
  lists: Lists;
  companies: ListItem[];
  packages: ScopePackage[];
  subPackages: ScopeSubPackage[];
  ppeTypes: PpeTypes;
  /** Filters from the address, for links from the overview. */
  initial: { show: string[]; trades: string[]; companies: string[]; search: string };
  today: string;
}) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState(initial.search);
  const [filter, setFilter] = useState(initial.show.filter((key) => Object.hasOwn(FILTERS, key)));
  const [trades, setTrades] = useState(initial.trades);
  const [ofCompany, setOfCompany] = useState(initial.companies);
  const canEditLists = useAccess().allCompanies;
  const [scope, setScope] = useState<ScopeChoice>({ sites: [], packages: [], subs: [] });
  const [closed, setClosed] = useState<string[]>([]);
  const [limit, setLimit] = useState(SHOW_STEP);
  const close = () => setOpen(null);

  const options = scopeOptions({ packages, subPackages }, scope);
  const chooseScope = (change: Partial<ScopeChoice>) => {
    const next = { ...scope, ...change };
    setScope({ ...next, ...scopeOptions({ packages, subPackages }, next).keep });
  };
  const codes = new Map(packages.map((p) => [p.id, p.code]));
  const inScope = (w: WorkerRow) =>
    (scope.sites.length === 0 || workerSites(w, packages).some((s) => scope.sites.includes(s))) &&
    (scope.packages.length === 0 ||
      scope.packages.some((id) => {
        const subs = subPackages.filter((s) => s.package_id === id && scope.subs.includes(s.id));
        return w.packages.includes(codes.get(id) ?? "") && (subs.length === 0 || subs.some((s) => w.sub_packages.includes(s.id)));
      }));

  const term = search.trim().toLowerCase();
  const found = workers.filter(
    (w) =>
      (filter.length === 0 || filter.some((key) => FILTERS[key].test(w))) &&
      (trades.length === 0 || trades.includes(w.trade ?? NO_TRADE)) &&
      ofCompanies(w, ofCompany) &&
      inScope(w) &&
      [w.worker_code, w.full_name, w.trade, w.fin, w.named_employer, w.payout_company, w.wp_no, w.passport_no, ...workerSites(w, packages), ...w.permits].some(
        (value) => value?.toLowerCase().includes(term),
      ),
  );

  // Only the scopes that are asked for, so a filter on one package does not also show the others.
  const tree = workTree(
    packages.filter((p) => options.packages.some((o) => o.value === p.id) && (scope.packages.length === 0 || scope.packages.includes(p.id))),
    subPackages,
  );
  const scoped = scope.sites.length + scope.packages.length > 0;
  const groups = groupWorkers(found, tree)
    .map((g) => ({ ...g, key: g.path.join("\0") }))
    .filter((g) => !scoped || g.path[0] !== NOT_ASSIGNED || g.workers.some((w) => w.packages.length === 0));
  // Rows are cut off at the limit; a closed group takes up none.
  const sizes = groups.map((g) => (closed.includes(g.key) ? 0 : g.workers.length));
  const before = (i: number) => sizes.slice(0, i).reduce((sum, n) => sum + n, 0);
  const listed = before(sizes.length);
  const shown = groups.map((g, i) => ({ ...g, rows: g.workers.slice(0, Math.max(0, Math.min(sizes[i], limit - before(i)))) }));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Workers</h1>
        <div className="flex flex-wrap gap-2">
          {canEditLists && (
            <Button variant="outline" onClick={() => setOpen({ name: "lists" })}>
              <ListChecks aria-hidden /> Lists
            </Button>
          )}
          <Button variant="outline" onClick={() => setOpen({ name: "import" })}>
            <Upload aria-hidden /> Import CSV
          </Button>
          <ExportMenu
            name="workers"
            count={found.length}
            rows={() => {
              const known = knownNames(lists, companies, packages, subPackages, ppeTypes);
              // A switched-off package or PPE type keeps its column while a worker has it.
              return exportTable(found, {
                permits: known.permits,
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

      <div className="flex flex-wrap items-end gap-3">
        <Input
          type="search"
          aria-label="Search workers"
          placeholder="Search ID, name, FIN, trade or site"
          className="max-w-xs"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setClosed([]); // or a match could sit unseen in a closed group
          }}
        />
        <CompanyFilter className={SHORT} value={ofCompany} onChange={setOfCompany} orNone />
        <MultiSelect
          label="Site" all="All sites" className={SHORT} options={options.sites.map(named)}
          value={scope.sites} onChange={(sites) => chooseScope({ sites })}
        />
        <MultiSelect
          label="Package" all="All packages" className={SHORT} options={options.packages}
          value={scope.packages} onChange={(ids) => chooseScope({ packages: ids })}
        />
        <MultiSelect
          label="Sub-package" className={SHORT} disabled={scope.packages.length === 0}
          all={scope.packages.length ? "All sub-packages" : "Package first"} options={options.subPackages}
          value={scope.subs} onChange={(subs) => chooseScope({ subs })}
        />
        <MultiSelect
          label="Trade" all="All trades" className={SHORT}
          options={[...lists.trades.map((t) => t.name), ...(workers.some((w) => !w.trade) ? [NO_TRADE] : [])].map(named)}
          value={trades} onChange={setTrades}
        />
        <MultiSelect
          label="Show" all="All workers" className={SHORT}
          options={Object.entries(FILTERS).map(([value, f]) => ({ value, label: f.label }))}
          value={filter} onChange={setFilter}
        />
      </div>

      <ExpandAll keys={groups.map((g) => g.key)} closed={closed} onChange={setClosed} />

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Worker ID</TableHead>
              <TableHead>Full name</TableHead>
              <TableHead>FIN</TableHead>
              <TableHead>Trade / designation</TableHead>
              <TableHead>Company</TableHead>
              <TableHead>Site</TableHead>
              <TableHead>Face enrolment</TableHead>
              <TableHead>Active</TableHead>
              <TableHead className={ACTIONS}><span className="sr-only">Actions</span></TableHead>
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
            {shown.map((g) => (
              <Fragment key={g.key}>
              <GroupRow
                path={g.path}
                count={g.workers.length}
                open={!closed.includes(g.key)}
                onToggle={() => setClosed(closed.includes(g.key) ? closed.filter((k) => k !== g.key) : [...closed, g.key])}
              />
            {g.rows.map((w) => (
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
                      <MissingNote missing={w.missing} />
                    </div>
                  </div>
                </TableCell>
                <TableCell className="font-mono">{w.fin ?? "–"}</TableCell>
                <TableCell>{w.trade ?? "–"}</TableCell>
                <TableCell className="max-w-56 min-w-40 whitespace-normal">
                  {w.payout_company ?? "–"}
                  {w.named_employer && w.named_employer !== w.payout_company && <span className="block text-xs text-muted-foreground">Work Permit: {w.named_employer}</span>}
                </TableCell>
                <TableCell className="max-w-48 whitespace-normal">{workerSites(w, packages).join(", ") || "–"}</TableCell>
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
                <TableCell className={ACTIONS}>
                  <div className="flex justify-end gap-2">
                    <Link
                      href={`/admin/ppe?q=${encodeURIComponent(w.worker_code)}`}
                      aria-label={`PPE of ${w.full_name}`}
                      className={cn(buttonVariants({ variant: "outline", size: "sm" }))}
                    >
                      PPE ({w.ppe_issued.length})
                    </Link>
                    {w.enrolled_at && (
                      <Button variant="outline" size="icon-sm" title="Reset face" aria-label={`Reset face of ${w.full_name}`} onClick={() => setOpen({ name: "reset", worker: w })}>
                        <ScanFace aria-hidden />
                      </Button>
                    )}
                    <Button variant="outline" size="icon-sm" title="Reset PIN" aria-label={`Reset PIN of ${w.full_name}`} onClick={() => setOpen({ name: "pin", worker: w })}>
                      <KeyRound aria-hidden />
                    </Button>
                    <Button variant="outline" size="sm" onClick={() => setOpen({ name: "edit", worker: w })}>
                      <Pencil aria-hidden /> Edit
                    </Button>
                    <Button variant="outline" size="icon-sm" title="Delete worker" aria-label={`Delete ${w.full_name}`} onClick={() => setOpen({ name: "delete", worker: w })}>
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
              </Fragment>
            ))}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm">
          <p>
            {found.length} {found.length === 1 ? "worker" : "workers"}
            {listed > found.length && ". Someone in several packages or sub-packages is listed under each"}
          </p>
          {listed > limit && (
            <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + SHOW_STEP)}>
              Show more
            </Button>
          )}
        </div>
      </div>

      {open?.name === "view" && (
        <WorkerPanel today={today} worker={open.worker} onClose={close} onEdit={() => setOpen({ name: "edit", worker: open.worker })} />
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
                  createWorker({ ...detailsFrom(v, form), trade, pin: v.pin }),
                ),
              "Worker added",
              close,
            )
          }
        >
          <div className="grid items-start gap-4 sm:grid-cols-2">
            <DetailFields lists={lists} companies={companies} packages={packages} subPackages={subPackages}>
              <Field label="PIN" {...pinField} required hint="4 to 8 digits. The worker chooses their own at the first sign-in." />
            </DetailFields>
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
            <DetailFields lists={lists} companies={companies} packages={packages} subPackages={subPackages} worker={open.worker} />
            <Field label="New PIN" {...pinField} hint="Leave empty to keep the current PIN. A new PIN also unlocks the worker, who then chooses their own." />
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
      {open?.name === "pin" && <ResetPinDialog worker={open.worker} onClose={close} />}
      {open?.name === "delete" && <DeleteWorkerDialog worker={open.worker} onClose={close} />}
      {open?.name === "lists" && <ListsDialog lists={lists} onClose={close} />}
      {open?.name === "import" && (
        <ImportDialog
          lists={lists}
          companies={companies}
          packages={packages}
          subPackages={subPackages}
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

/** One Site > Package > Sub-package line above its workers. Clicking it hides or shows them. */
function GroupRow({ path, count, open, onToggle }: { path: string[]; count: number; open: boolean; onToggle: () => void }) {
  return (
    <TableRow className="bg-muted hover:bg-muted">
      <TableCell colSpan={9} className="p-0">
        <button
          type="button"
          aria-expanded={open}
          onClick={onToggle}
          className="flex min-h-11 w-full items-center gap-1.5 px-3 text-left outline-none focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset"
        >
          <ChevronDown aria-hidden className={cn("size-4 shrink-0 transition-transform", !open && "-rotate-90")} />
          {path.map((name, i) => (
            <Fragment key={i}>
              {i > 0 && <span className="text-muted-foreground">&gt;</span>}
              <span className={i === path.length - 1 ? "font-semibold" : undefined}>{name}</span>
            </Fragment>
          ))}
          <span className="ml-1 text-muted-foreground tabular-nums">({count})</span>
        </button>
      </TableCell>
    </TableRow>
  );
}

function DetailFields({
  lists,
  companies,
  packages,
  subPackages,
  worker: w,
  children,
}: {
  lists: Lists;
  companies: ListItem[];
  packages: ScopePackage[];
  subPackages: ScopeSubPackage[];
  worker?: WorkerRow;
  /** Comes after the Worker ID. */
  children?: ReactNode;
}) {
  return (
    <>
      <Field label="Worker name" name="full_name" required maxLength={120} defaultValue={w?.full_name} />
      <IdFields fin={w?.fin ?? ""} code={w?.worker_code ?? ""} />
      {children}
      <TradeField trades={lists.trades} current={w?.trade ?? ""} />
      <CompanyFields companies={companies} permit={w?.named_employer ?? ""} payout={w?.payout_company ?? ""} isWorker={Boolean(w)} />
      <Field label="WP No" name="wp_no" maxLength={20} defaultValue={w?.wp_no ?? ""} />
      <Field label="WP expiry date" name="wp_expires_on" type="date" defaultValue={w?.wp_expires_on ?? ""} />
      <Field label="Passport No" name="passport_no" maxLength={20} defaultValue={w?.passport_no ?? ""} />
      <Field label="Nationality" name="nationality" maxLength={80} defaultValue={w?.nationality ?? ""} />
      <Field label="Date of birth" name="date_of_birth" type="date" defaultValue={w?.date_of_birth ?? ""} />
      <PermitsField permits={lists.permits} current={w?.permits} expiry={w?.permit_expiry} />
      <ScopeField packages={packages} subPackages={subPackages} sites={lists.sites} worker={w} />
      <div className="space-y-1 rounded-lg border p-3 text-sm">
        <p className="font-medium">PPE issued</p>
        <p>{w?.ppe_issued.join(", ") || "None yet"}</p>
        <p className="text-muted-foreground">Issue items on the PPE page, with a date and photos.</p>
      </div>
    </>
  );
}

/** Everything that is set up, with switched-off entries, since some workers may still have them. */
function knownNames(lists: Lists, companies: ListItem[], packages: ScopePackage[], subPackages: ScopeSubPackage[], ppeTypes: PpeTypes) {
  const names = (items: ListItem[]) => items.map((i) => i.name);
  return {
    trades: names(lists.trades),
    companies: names(companies),
    sites: names(lists.sites),
    permits: names(lists.permits),
    // In the same order as the Packages page.
    packages: workTree(packages, subPackages).flatMap((s) => s.packages.map((p) => ({ ...p, subs: p.subPackages }))),
    ppe: ppeTypes.items.map((type) => ({
      name: type.name,
      is_active: type.is_active,
      subs: names(ppeTypes.subItems.filter((s) => s.ppe_item_id === type.id)),
    })),
  };
}

type ImportProps = {
  lists: Lists;
  companies: ListItem[];
  packages: ScopePackage[];
  subPackages: ScopeSubPackage[];
  ppeTypes: PpeTypes;
  /** Worker IDs that are already in the list. */
  existing: ReadonlySet<string>;
  onClose: () => void;
};

function ImportDialog({ lists, companies, packages, subPackages, ppeTypes, existing, onClose }: ImportProps) {
  const [parsed, setParsed] = useState<ParsedWorkers | null>(null);
  const [pending, start] = useTransition();
  const access = useAccess();
  const mine = access.allCompanies ? null : access.companies;
  const BATCH = 50;
  const known = knownNames(lists, companies, packages, subPackages, ppeTypes);
  const template = () => {
    const on = <T extends { is_active: boolean }>(items: T[]) => items.filter((i) => i.is_active);
    return workerTemplate({
      ...known,
      trades: on(lists.trades).map((t) => t.name),
      companies: [...(mine ?? []), ...on(companies).map((c) => c.name)],
      sites: on(lists.sites).map((s) => s.name),
      permits: on(lists.permits).map((p) => p.name),
      packages: on(known.packages),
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
      const importId = crypto.randomUUID();
      try {
        for (let i = 0; i < parsed.rows.length; i += BATCH) {
          const result = await importWorkers(parsed.rows.slice(i, i + BATCH), importId);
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
          . It has a column for each of your current certificates, packages and PPE types. For a certificate write its
          expiry date, such as 31/12/2027, or No expiry. For a package write its
          sub-packages, such as L2;L3, or Yes for the whole package. For PPE write the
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
          setParsed(file ? parseWorkerCsv(await file.text(), known, existing, mine) : null);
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
