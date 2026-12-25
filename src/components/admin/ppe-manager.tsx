"use client";

import { Plus, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useEffect, useEffectEvent, useId, useState } from "react";
import { deletePpeIssue, getPpePhotos, savePpeIssue, setPpeStatus } from "@/app/admin/actions";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { PhotoPicker, usePhotoDraft } from "@/components/photo-picker";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NO_TRADE } from "@/lib/attendance-report";
import type { ListItem, PpeReportRow, PpeStatus, PpeSubItem } from "@/lib/database.types";
import { formatDate, formatDateTime } from "@/lib/dates";
import { cn } from "@/lib/utils";

type Types = { items: ListItem[]; subItems: PpeSubItem[] };
type WorkerOption = { id: string; worker_code: string; full_name: string };
type DialogState =
  /** `from` is the record to correct, or the one to replace. */
  | { name: "issue" }
  | { name: "edit" | "replace" | "delete" | "view"; from: PpeReportRow }
  | null;

const SHOW_STEP = 100;
const STATUS_STYLE: Record<PpeStatus, string> = {
  "In use": GOOD,
  Damaged: BAD,
  Returned: "border-transparent bg-secondary",
};
const FILTERS: Record<string, { label: string; test: (r: PpeReportRow) => boolean }> = {
  "in-use": { label: "In use", test: (r) => r.status === "In use" },
  current: { label: "Held now", test: (r) => r.status !== "Returned" },
  damaged: { label: "Damage reported", test: (r) => r.status === "Damaged" },
  "no-photo": { label: "No proof photo", test: (r) => r.status !== "Returned" && r.photos.length === 0 },
  "by-worker": { label: "Added by worker", test: (r) => r.status !== "Returned" && r.added_by_worker },
  returned: { label: "Returned", test: (r) => r.status === "Returned" },
};
const itemLabel = (r: PpeReportRow) => (r.sub_item_name ? `${r.item_name}, ${r.sub_item_name}` : r.item_name);

export function PpeManager(p: {
  records: PpeReportRow[];
  types: Types;
  workers: WorkerOption[];
  today: string;
  /** Filters from the address, for links from the overview. */
  initial: { show: string[]; items: string[]; trades: string[]; workers: string[] };
  initialSearch: string;
}) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState(p.initialSearch);
  const [filter, setFilter] = useState(() => {
    if (p.initial.show.includes("all")) return [];
    const known = p.initial.show.filter((key) => Object.hasOwn(FILTERS, key));
    return known.length ? known : ["current"];
  });
  const [items, setItems] = useState(p.initial.items);
  const [trades, setTrades] = useState(p.initial.trades);
  const [who, setWho] = useState(p.initial.workers);
  const [limit, setLimit] = useState(SHOW_STEP);
  const close = () => setOpen(null);

  const term = search.trim().toLowerCase();
  const found = p.records.filter(
    (r) =>
      (filter.length === 0 || filter.some((key) => FILTERS[key].test(r))) &&
      (items.length === 0 || items.includes(r.item_name)) &&
      (trades.length === 0 || trades.includes(r.trade ?? NO_TRADE)) &&
      (who.length === 0 || who.includes(r.worker_is_active ? "active" : "inactive")) &&
      [r.worker_code, r.worker_name, r.item_name, r.sub_item_name].some((v) => v?.toLowerCase().includes(term)),
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">PPE</h1>
        <div className="flex flex-wrap gap-2">
          <Link href="/admin/ppe/types" className={cn(buttonVariants({ variant: "outline" }))}>
            PPE types
          </Link>
          <Button onClick={() => setOpen({ name: "issue" })}>
            <Plus aria-hidden /> Issue PPE
          </Button>
        </div>
      </div>

      <div className="flex flex-wrap items-end gap-3">
        <Input
          type="search"
          aria-label="Search PPE"
          placeholder="Search worker or PPE"
          className="max-w-xs"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
        />
        <MultiSelect
          label="Show" all="All records" className={SHORT}
          options={Object.entries(FILTERS).map(([value, f]) => ({ value, label: f.label }))}
          value={filter} onChange={setFilter}
        />
        <MultiSelect
          label="PPE" all="All PPE" className={SHORT}
          options={p.types.items.map((i) => named(i.name))}
          value={items} onChange={setItems}
        />
        <MultiSelect
          label="Trade" all="All trades" className={SHORT}
          options={[...new Set(p.records.map((r) => r.trade ?? NO_TRADE))].sort().map(named)}
          value={trades} onChange={setTrades}
        />
        <MultiSelect
          label="Workers" all="All workers" className={SHORT}
          options={[{ value: "active", label: "Active" }, { value: "inactive", label: "Inactive" }]}
          value={who} onChange={setWho}
        />
      </div>

      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Worker</TableHead>
              <TableHead>PPE</TableHead>
              <TableHead>Issued</TableHead>
              <TableHead>Proof photos</TableHead>
              <TableHead>Status</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {found.length === 0 && (
              <TableRow>
                <TableCell colSpan={6} className="h-32 text-center text-base text-muted-foreground">
                  {p.records.length === 0 ? "No PPE issued yet." : "No PPE matches."}
                </TableCell>
              </TableRow>
            )}
            {found.slice(0, limit).map((r) => (
              <TableRow key={r.id}>
                <TableCell>
                  <p className="font-semibold">{r.worker_name}</p>
                  <p className="text-muted-foreground">
                    {r.worker_code}
                    {r.trade && `, ${r.trade}`}
                  </p>
                </TableCell>
                <TableCell>
                  <p>{r.item_name}</p>
                  {r.sub_item_name && <p className="text-muted-foreground">{r.sub_item_name}</p>}
                  {r.added_by_worker && <Badge variant="outline" className="mt-1">Added by worker</Badge>}
                </TableCell>
                <TableCell>{r.issued_on ? formatDate(r.issued_on) : "Not recorded"}</TableCell>
                <TableCell>{r.photos.length > 0 ? r.photos.length : <span className="text-muted-foreground">None</span>}</TableCell>
                <TableCell>
                  <Badge variant="outline" className={STATUS_STYLE[r.status]}>
                    {r.status === "Damaged" && <TriangleAlert aria-hidden />}
                    {r.status}
                  </Badge>
                  {r.status === "Damaged" && (
                    <p className="mt-1 line-clamp-2 max-w-56 text-xs whitespace-normal text-muted-foreground">{r.damage_note}</p>
                  )}
                </TableCell>
                <TableCell className="text-right">
                  <Button
                    variant="outline"
                    size="sm"
                    aria-label={`Open ${itemLabel(r)} of ${r.worker_name}`}
                    onClick={() => setOpen({ name: "view", from: r })}
                  >
                    Open
                  </Button>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <div className="flex items-center justify-between gap-3 border-t px-4 py-3 text-sm">
          <p>Showing {Math.min(limit, found.length)} of {found.length}</p>
          {found.length > limit && (
            <Button variant="outline" size="sm" onClick={() => setLimit((n) => n + SHOW_STEP)}>Show more</Button>
          )}
        </div>
      </div>

      {open?.name === "view" && (
        <RecordDialog
          record={open.from}
          pending={pending}
          onClose={close}
          onOpen={(name) => setOpen({ name, from: open.from })}
          onStatus={(status, message) => run(() => setPpeStatus(open.from.id, status), message, close)}
        />
      )}
      {(open?.name === "issue" || open?.name === "edit" || open?.name === "replace") && (
        <IssueDialog
          {...p}
          mode={open.name}
          from={"from" in open ? open.from : null}
          // Opened from one worker's PPE, so that worker is the likely one.
          suggested={p.workers.find((w) => w.worker_code === search.trim().toUpperCase())?.worker_code}
          pending={pending}
          onClose={close}
          onSubmit={(form) =>
            run(
              async () => {
                if (open.name === "issue") return savePpeIssue(null, form);
                return open.name === "edit" ? savePpeIssue(open.from.id, form) : savePpeIssue(null, form, open.from.id);
              },
              open.name === "edit" ? "Changes saved" : "PPE issued",
              close,
            )
          }
        />
      )}
      {open?.name === "delete" && (
        <FormDialog
          title="Delete this record?"
          description={`${itemLabel(open.from)} for ${open.from.worker_name}, with its photos. This cannot be undone. If the worker handed it back, mark it returned instead.`}
          submitLabel="Delete"
          destructive
          pending={pending}
          onClose={close}
          onSubmit={() => run(() => deletePpeIssue(open.from.id), "Record deleted", close)}
        />
      )}
    </>
  );
}

function IssueDialog(p: {
  mode: "issue" | "edit" | "replace";
  from: PpeReportRow | null;
  suggested: string | undefined;
  types: Types;
  workers: WorkerOption[];
  today: string;
  pending: boolean;
  onClose: () => void;
  onSubmit: (form: FormData) => void;
}) {
  const id = useId();
  const { from, mode } = p;
  const draft = usePhotoDraft();
  const saved = mode === "edit" ? from : null;
  const [ready, setReady] = useState(!saved?.photos.length);
  const { load } = draft;
  const loadSaved = useEffectEvent((links: Record<string, string>) => {
    load((saved?.photos ?? []).map((path) => ({ path, url: links[path] ?? null })));
    setReady(true);
  });
  useEffect(() => {
    if (!saved?.photos.length) return;
    let current = true;
    getPpePhotos(saved.id)
      .catch(() => ({}))
      .then((links) => current && loadSaved(links));
    return () => {
      current = false;
    };
  }, [saved]);
  const [itemId, setItemId] = useState(from?.ppe_item_id ?? "");
  const items = p.types.items.filter((i) => i.is_active || i.id === from?.ppe_item_id);
  const subItems = p.types.subItems.filter(
    (s) => s.ppe_item_id === itemId && (s.is_active || s.id === from?.ppe_sub_item_id),
  );
  return (
    <FormDialog
      title={mode === "issue" ? "Issue PPE" : mode === "edit" ? "Edit record" : "Issue a replacement"}
      description={mode === "replace" ? "The old item will be marked returned." : undefined}
      submitLabel={mode === "edit" ? "Save changes" : "Issue"}
      pending={p.pending}
      disabled={draft.busy || !ready}
      onClose={p.onClose}
      onSubmit={(_, form) => {
        draft.appendTo(form);
        p.onSubmit(form);
      }}
    >
      <Field
        label="Worker"
        name="worker_code"
        list={`${id}-workers`}
        required
        readOnly={mode !== "issue"}
        placeholder="Type a name or Worker ID"
        defaultValue={from?.worker_code ?? p.suggested}
      />
      <datalist id={`${id}-workers`}>
        {p.workers.map((w) => (
          <option key={w.id} value={w.worker_code}>{w.full_name}</option>
        ))}
      </datalist>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-item`}>PPE</Label>
        <NativeSelect id={`${id}-item`} name="ppe_item_id" required value={itemId} onChange={(e) => setItemId(e.target.value)}>
          <option value="">Choose PPE</option>
          {items.map((i) => (
            <option key={i.id} value={i.id}>{i.name}</option>
          ))}
        </NativeSelect>
      </div>
      <div className="space-y-1.5">
        <Label htmlFor={`${id}-sub`}>Sub-category</Label>
        <NativeSelect
          key={itemId}
          id={`${id}-sub`}
          name="ppe_sub_item_id"
          required={subItems.length > 0}
          defaultValue={from?.ppe_item_id === itemId ? (from.ppe_sub_item_id ?? "") : ""}
        >
          <option value="">{!itemId ? "PPE first" : subItems.length > 0 ? "Choose sub-category" : "None for this PPE"}</option>
          {subItems.map((s) => (
            <option key={s.id} value={s.id}>{s.name}</option>
          ))}
        </NativeSelect>
      </div>
      <Field
        label="Issue date"
        name="issued_on"
        type="date"
        required
        max={p.today}
        defaultValue={mode === "edit" ? (from?.issued_on ?? "") : p.today}
      />
      {ready ? (
        <PhotoPicker label="Proof photos" hint="The worker with the PPE, or their signed form. The worker can see them." draft={draft} />
      ) : (
        <p className="text-muted-foreground">Loading photos…</p>
      )}
    </FormDialog>
  );
}

function RecordDialog(p: {
  record: PpeReportRow;
  pending: boolean;
  onClose: () => void;
  onOpen: (name: "edit" | "replace" | "delete") => void;
  onStatus: (status: "In use" | "Returned", message: string) => void;
}) {
  const r = p.record;
  const [photos, setPhotos] = useState<Record<string, string> | null>(null);
  useEffect(() => {
    let current = true;
    getPpePhotos(r.id)
      .catch(() => ({}))
      .then((links) => current && setPhotos(links));
    return () => {
      current = false;
    };
  }, [r.id]);

  return (
    <Dialog open onOpenChange={(open) => !open && p.onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">{itemLabel(r)}</DialogTitle>
          <DialogDescription>
            {r.worker_name} ({r.worker_code}). {r.issued_on ? `Issued ${formatDate(r.issued_on)}.` : "Issue date not recorded."}
            {r.added_by_worker && " Added by the worker."}
            {r.returned_at && ` Returned ${formatDateTime(r.returned_at)}.`}
          </DialogDescription>
        </DialogHeader>
        <PpePhotos caption="Proof photos" paths={r.photos} links={photos} />
        {r.damage_reported_at && <PpePhotos caption="Damage photos" paths={r.damage_photos} links={photos} />}
        {r.damage_reported_at && (
          <div className={cn("rounded-lg border p-3", r.status === "Damaged" && "border-destructive")}>
            <p className="flex items-center gap-2 font-semibold">
              <TriangleAlert aria-hidden className="size-4 text-destructive" /> Damage reported {formatDateTime(r.damage_reported_at)}
            </p>
            <p className="mt-1 break-words whitespace-pre-line">{r.damage_note}</p>
          </div>
        )}
        <div className="flex flex-wrap gap-2 border-t pt-4">
          {r.status !== "Returned" && (
            <Button disabled={p.pending} variant={r.status === "Damaged" ? "default" : "outline"} onClick={() => p.onOpen("replace")}>
              Replace
            </Button>
          )}
          {r.status === "Damaged" && (
            <Button disabled={p.pending} variant="outline" onClick={() => p.onStatus("In use", "Marked as still usable")}>
              Still usable
            </Button>
          )}
          {r.status !== "Returned" && (
            <Button disabled={p.pending} variant="outline" onClick={() => p.onStatus("Returned", "Marked returned")}>
              Mark returned
            </Button>
          )}
          <Button disabled={p.pending} variant="outline" onClick={() => p.onOpen("edit")}>Edit</Button>
          <Button disabled={p.pending} variant="destructive" onClick={() => p.onOpen("delete")}>Delete</Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}

function PpePhotos({ caption, paths, links }: { caption: string; paths: string[]; links: Record<string, string> | null }) {
  return (
    <section className="space-y-2">
      <h3 className="font-semibold">
        {caption}: {paths.length || "none"}
      </h3>
      {paths.length > 0 && (
        <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          {paths.map((path, i) => (
            <li key={path} className="flex aspect-[4/3] items-center justify-center overflow-hidden rounded-lg bg-muted">
              {links?.[path] ? (
                <a href={links[path]} target="_blank" rel="noreferrer" className="size-full">
                  {/* eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised */}
                  <img src={links[path]} alt={`${caption} ${i + 1}`} className="size-full object-contain" />
                </a>
              ) : (
                <span className="p-2 text-center text-muted-foreground">{links ? "Could not be loaded" : "Loading…"}</span>
              )}
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}
