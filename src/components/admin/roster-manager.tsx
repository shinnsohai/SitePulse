"use client";

import { CalendarPlus, ChevronLeft, ChevronRight, Copy, Pencil, Plus, Send, Trash2 } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";
import { assignRoster, copyRoster, editRoster, publishRoster, removeRoster } from "@/app/admin/roster-actions";
import type { RosterWorker } from "@/app/admin/(dashboard)/roster/page";
import { CompanyFilter, useAccess } from "@/components/admin/access";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { BriefingDialog, DayNoteDialog } from "@/components/admin/briefing-dialogs";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { RosterViews } from "@/components/admin/roster-views";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ofCompanies } from "@/lib/companies";
import type { ListItem, Package, PackageBriefing, PlannedPlace, RosterBoardRow, RosterNote, ShiftTime, SubPackage } from "@/lib/database.types";
import { addDays, formatDay, formatDateTime } from "@/lib/dates";
import { mondayOf } from "@/lib/roster";
import { shiftTimes } from "@/lib/roster-plan";
import { cn } from "@/lib/utils";
import { NO_SITE } from "@/lib/work-scope";

export type Lists = { packages: Package[]; subPackages: SubPackage[]; trades: ListItem[]; shifts: ShiftTime[] };
type Props = Lists & {
  day: string;
  today: string;
  rows: RosterBoardRow[];
  /** Monday to Sunday. */
  week: { day: string; workers: number; to_publish: number; unread: number }[];
  notes: RosterNote[];
  briefings: PackageBriefing[];
  onLeave: string[];
  workers: RosterWorker[];
};
type DialogState =
  /** Without workers, the dialog asks for them. */
  | { name: "assign"; workers?: string[]; second?: boolean }
  | { name: "edit"; row: RosterBoardRow; place: PlannedPlace }
  | { name: "remove"; ids: string[]; words: string }
  | { name: "copy" | "publish" }
  | { name: "briefing" | "note"; pkg: Package }
  | null;

const BOX = "size-4 shrink-0 accent-primary";
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;
const WAITING = ["new", "changed", "removed"];
const STATES = {
  waiting: { label: "To publish", has: (r: RosterBoardRow) => WAITING.includes(r.state) },
  unread: { label: "Not read yet", has: (r: RosterBoardRow) => !WAITING.includes(r.state) && !r.read_at },
  read: { label: "Read", has: (r: RosterBoardRow) => !WAITING.includes(r.state) && r.read_at !== null },
};
type StateKey = keyof typeof STATES;

export function RosterManager(p: Props) {
  const { day, today, rows, week, packages, subPackages, trades, workers } = p;
  const { pending, run } = useAction();
  const { allCompanies } = useAccess();
  const [open, setOpen] = useState<DialogState>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [inPackages, setInPackages] = useState<string[]>([]);
  const [inCompanies, setInCompanies] = useState<string[]>([]);
  const [states, setStates] = useState<string[]>([]);
  const close = () => setOpen(null);
  const isOver = day < today;
  const byId = new Map(workers.map((w) => [w.id, w]));
  const leave = new Set(p.onLeave);

  const term = search.trim().toLowerCase();
  const shown = rows.filter((r) => {
    const worker = byId.get(r.worker_id);
    return (
      [r.worker_code, r.worker_name].some((v) => v.toLowerCase().includes(term)) &&
      (inPackages.length === 0 || r.places.some((x) => inPackages.includes(x.package_id))) &&
      (inCompanies.length === 0 || (worker !== undefined && ofCompanies(worker, inCompanies))) &&
      (states.length === 0 || states.some((s) => STATES[s as StateKey].has(r)))
    );
  });
  const chosen = rows.filter((r) => ticked.includes(r.worker_id));
  const all = shown.length > 0 && shown.every((r) => ticked.includes(r.worker_id));
  const placed = rows.filter((r) => r.places.length > 0);
  const toPublish = week.find((d) => d.day === day)?.to_publish ?? 0;
  const later = week.filter((d) => d.day >= today && d.to_publish > 0);
  const used = packages.filter((x) => placed.some((r) => r.places.some((y) => y.package_id === x.id)));
  const clear = () => {
    close();
    setTicked([]);
  };

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Roster, {formatDay(day)}</h1>
        {!isOver && (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" onClick={() => setOpen({ name: "copy" })}><Copy aria-hidden /> Copy days</Button>
            <Button variant="outline" onClick={() => setOpen({ name: "assign" })}><CalendarPlus aria-hidden /> Assign workers</Button>
            <Button disabled={later.length === 0} onClick={() => setOpen({ name: "publish" })}><Send aria-hidden /> Publish</Button>
          </div>
        )}
      </div>
      <RosterViews current="day" />
      <Week day={day} today={today} week={week} />
      <p className="text-muted-foreground">
        {people(placed.length)} on the roster, {people(workers.filter((w) => !leave.has(w.id)).length - placed.filter((r) => !leave.has(r.worker_id)).length)} without a place, {leave.size} on leave.{" "}
        {isOver ? "This day is over, so its roster cannot change." : toPublish > 0 ? "Workers see nothing of a change until you publish it." : ""}
      </p>

      {used.length > 0 && (
        <section aria-label="Briefing by package" className="divide-y rounded-xl border bg-card text-sm">
          {used.map((pkg) => {
            const note = p.notes.find((n) => n.package_id === pkg.id);
            const briefing = p.briefings.find((b) => b.package_id === pkg.id);
            return (
              <div key={pkg.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 px-5 py-3">
                <div className="min-w-0 flex-1 basis-72">
                  <p className="font-medium">{pkg.name}: {people(placed.filter((r) => r.places.some((x) => x.package_id === pkg.id)).length)}</p>
                  <p className="text-muted-foreground">{briefing ? [briefing.place, briefing.contact].filter(Boolean).join(". ") || "Briefing without a place or contact person" : "No briefing yet"}</p>
                  {note && <p className="whitespace-pre-line">Note for the day: {note.note}</p>}
                </div>
                {allCompanies && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" aria-label={`Briefing for ${pkg.name}`} onClick={() => setOpen({ name: "briefing", pkg })}>Briefing</Button>
                    {!isOver && <Button variant="outline" size="sm" aria-label={`Note for ${pkg.name} on this day`} onClick={() => setOpen({ name: "note", pkg })}>Note for the day</Button>}
                  </div>
                )}
              </div>
            );
          })}
        </section>
      )}

      <div className="flex flex-wrap items-end gap-3">
        <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
        <MultiSelect label="Package" all="All packages" className={SHORT} options={used.map((x) => ({ value: x.id, label: x.name }))} value={inPackages} onChange={setInPackages} />
        <CompanyFilter className={SHORT} value={inCompanies} onChange={setInCompanies} />
        <MultiSelect label="Status" all="Any status" className={SHORT} options={Object.entries(STATES).map(([value, s]) => ({ value, label: s.label }))} value={states} onChange={setStates} />
        {chosen.length > 0 && (
          <div className="flex gap-2">
            <Button onClick={() => setOpen({ name: "assign", workers: chosen.map((r) => r.worker_id) })}>Move {people(chosen.length)}</Button>
            <Button
              variant="destructive" disabled={chosen.every((r) => r.places.length === 0)}
              onClick={() => setOpen({ name: "remove", ids: chosen.flatMap((r) => r.places.map((x) => x.id)), words: people(chosen.length) })}
            >Take off</Button>
          </div>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              {!isOver && (
                <TableHead className="w-10">
                  <input
                    type="checkbox" aria-label="Tick everyone shown" className={BOX} checked={all} disabled={shown.length === 0}
                    onChange={() => setTicked(all ? ticked.filter((t) => !shown.some((r) => r.worker_id === t)) : [...new Set([...ticked, ...shown.map((r) => r.worker_id)])])}
                  />
                </TableHead>
              )}
              <TableHead>Worker</TableHead>
              <TableHead>Place and role</TableHead>
              <TableHead>Status</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && (
              <TableRow>
                <TableCell colSpan={4} className="h-40 text-center text-base text-muted-foreground">
                  {rows.length > 0 ? "Nobody matches." : isOver ? "There was no roster on this day." : "Nobody is on the roster yet. Assign workers, or copy another day."}
                </TableCell>
              </TableRow>
            )}
            {shown.map((r) => (
              <TableRow key={r.worker_id}>
                {!isOver && (
                  <TableCell className="align-top">
                    <input
                      type="checkbox" aria-label={`Tick ${r.worker_name}`} className={BOX} checked={ticked.includes(r.worker_id)}
                      onChange={(e) => setTicked(e.target.checked ? [...ticked, r.worker_id] : ticked.filter((t) => t !== r.worker_id))}
                    />
                  </TableCell>
                )}
                <TableCell className="align-top">
                  <p className="font-medium">{r.worker_name}</p>
                  <p className="text-muted-foreground"><span className="font-mono">{r.worker_code}</span>{r.trade && `, ${r.trade}`}</p>
                  {leave.has(r.worker_id) && <Badge variant="outline" className={cn("mt-1", BAD)}>On leave this day</Badge>}
                </TableCell>
                <TableCell className="whitespace-normal">
                  {r.places.length === 0 && <p className="text-muted-foreground">Taken off</p>}
                  <ul className="space-y-2">
                    {r.places.map((x) => (
                      <li key={x.id} className="flex items-start justify-between gap-3">
                        <div className="min-w-48">
                          <p>{[shiftName(x, p.shifts), packages.find((k) => k.id === x.package_id)?.name, subPackages.find((s) => s.id === x.sub_package_id)?.name ?? "any area"].join(", ")}</p>
                          <p className="text-muted-foreground">{[trades.find((t) => t.id === x.role_id)?.name ?? "No role", x.contact, x.note].filter(Boolean).join(". ")}</p>
                        </div>
                        {!isOver && (
                          <div className="flex shrink-0 gap-1.5">
                            <Button variant="outline" size="icon-sm" title="Edit" aria-label={`Edit this place of ${r.worker_name}`} onClick={() => setOpen({ name: "edit", row: r, place: x })}><Pencil aria-hidden /></Button>
                            <Button variant="outline" size="icon-sm" title="Add a second place" aria-label={`Add a second place for ${r.worker_name}`} onClick={() => setOpen({ name: "assign", workers: [r.worker_id], second: true })}><Plus aria-hidden /></Button>
                            <Button variant="outline" size="icon-sm" title="Take off" aria-label={`Take ${r.worker_name} off this place`} onClick={() => run(() => removeRoster([x.id]), `${r.worker_name} taken off`)} disabled={pending}><Trash2 aria-hidden /></Button>
                          </div>
                        )}
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell className="align-top"><State row={r} /></TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        <p className="border-t px-4 py-3 text-sm text-muted-foreground">{people(shown.length)}</p>
      </div>

      {open?.name === "assign" && (
        <AssignDialog
          {...p} leave={leave} fixed={open.workers} second={open.second} placed={placed.map((r) => r.worker_id)} pending={pending} onClose={close}
          onSubmit={(who, place, second) => run(() => assignRoster(day, who, place, second), `${people(who.length)} assigned`, clear)}
        />
      )}
      {open?.name === "edit" && (
        <FormDialog
          title={`${open.row.worker_name}, ${formatDay(day)}`} submitLabel="Save changes" pending={pending} onClose={close}
          onSubmit={(v) => run(() => editRoster(open.place.id, v), "Changes saved", close)}
        >
          <PlaceFields {...p} current={open.place} ownTrade={open.row.trade} />
        </FormDialog>
      )}
      {open?.name === "remove" && (
        <FormDialog
          title={`Take ${open.words} off the roster?`} submitLabel="Take off" destructive pending={pending} onClose={close}
          description={`For ${formatDay(day)} only. Those who were told already get a message once you publish.`}
          onSubmit={() => run(() => removeRoster(open.ids), `${open.words} taken off`, clear)}
        />
      )}
      {open?.name === "copy" && <CopyDialog day={day} today={today} pending={pending} onClose={close} onSubmit={(pairs) => run(() => copyRoster(pairs), null, close)} />}
      {open?.name === "publish" && (
        <PublishDialog day={day} toPublish={toPublish} later={later} pending={pending} onClose={close} onSubmit={(days) => run(() => publishRoster(days), null, close)} />
      )}
      {open?.name === "briefing" && <BriefingDialog pkg={open.pkg} briefing={p.briefings.find((b) => b.package_id === open.pkg.id)} onClose={close} />}
      {open?.name === "note" && <DayNoteDialog day={day} pkg={open.pkg} note={p.notes.find((n) => n.package_id === open.pkg.id)} onClose={close} />}
    </>
  );
}

function Week({ day, today, week }: Pick<Props, "day" | "today" | "week">) {
  const list = useRef<HTMLUListElement>(null);
  // On a phone, only some days fit beside each other.
  useEffect(() => {
    const ul = list.current;
    const li = ul?.querySelector("[aria-current]")?.parentElement;
    if (ul && li) ul.scrollLeft = li.offsetLeft - ul.offsetLeft - (ul.clientWidth - li.clientWidth) / 2;
  }, []);
  const go = (to: string, label: string, icon: React.ReactNode) => (
    <Link href={`/admin/roster?day=${to}`} aria-label={label} title={label} className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>{icon}</Link>
  );
  return (
    <nav aria-label="Days" className="flex items-center gap-2">
      {go(addDays(day, -7), "Week before", <ChevronLeft aria-hidden />)}
      <ul ref={list} className="grid min-w-0 flex-1 auto-cols-[minmax(7rem,1fr)] grid-flow-col gap-2 overflow-x-auto p-1">
        {week.map((d) => (
          <li key={d.day}>
            <Link
              href={`/admin/roster?day=${d.day}`} aria-current={d.day === day ? "date" : undefined}
              className={cn("block h-full rounded-xl border bg-card px-3 py-2 text-sm outline-none focus-visible:ring-3 focus-visible:ring-ring", d.day === day ? "border-foreground ring-1 ring-foreground" : "hover:bg-muted", d.day < today && "text-muted-foreground")}
            >
              <span className="block font-semibold">{formatDay(d.day)}{d.day === today && " (today)"}</span>
              <span className="block">{people(d.workers)}</span>
              {d.to_publish > 0 && d.day >= today && <span className="block font-medium text-destructive">{d.to_publish} to publish</span>}
              {d.unread > 0 && <span className="block text-muted-foreground">{d.unread} not read</span>}
            </Link>
          </li>
        ))}
      </ul>
      {go(addDays(day, 7), "Week after", <ChevronRight aria-hidden />)}
    </nav>
  );
}

const WAITING_WORDS: Partial<Record<RosterBoardRow["state"], string>> = { new: "Not published", changed: "Change not published", removed: "Not published" };
function State({ row: r }: { row: RosterBoardRow }) {
  const waiting = WAITING_WORDS[r.state];
  if (waiting) return <Badge variant="outline">{waiting}</Badge>;
  return (
    <>
      {r.read_at ? <Badge variant="outline" className={GOOD}>Read</Badge> : <Badge variant="outline" className={BAD}>Not read yet</Badge>}
      <p className="mt-1 text-xs text-muted-foreground">
        {r.read_at ? `${formatDateTime(r.read_at)}${r.read_on ? `, on ${r.read_on}` : ""}` : r.published_at && `Published ${formatDateTime(r.published_at)}${r.published_by_name ? ` by ${r.published_by_name}` : ""}`}
      </p>
    </>
  );
}

export const shiftName = (x: { shift: string; shift_id?: string | null }, shifts: ShiftTime[]) => {
  const s = shifts.find((y) => y.id === x.shift_id);
  return s ? `${s.name} (${shiftTimes(s)})` : x.shift;
};
/** `plain` also offers Day and Night without times. */
export function ShiftOptions({ shifts, current, plain }: { shifts: ShiftTime[]; current?: string | null; plain?: boolean }) {
  return (
    <>
      {shifts.filter((s) => s.is_active || s.id === current).map((s) => <option key={s.id} value={s.id}>{s.code}: {s.name}, {shiftTimes(s)}</option>)}
      {plain && <><option>Day</option><option>Night</option></>}
    </>
  );
}

/** Submits what rosterPlaceSchema reads. */
export function PlaceFields({ packages, subPackages, trades, shifts, briefings, current, ownTrade, note = true, shift = true }: Lists & { briefings: PackageBriefing[]; current?: Partial<PlannedPlace>; ownTrade?: string | null; note?: boolean; shift?: boolean }) {
  const id = useId();
  const [pkg, setPkg] = useState(current?.package_id ?? "");
  const [area, setArea] = useState(current?.sub_package_id ?? "");
  const areas = subPackages.filter((s) => s.package_id === pkg && (s.is_active || s.id === current?.sub_package_id));
  const usual = briefings.find((b) => b.package_id === pkg)?.contact;
  return (
    <>
      <div className="grid gap-4 sm:grid-cols-2">
        {shift && (
          <div className="space-y-1.5">
            <Label htmlFor={`${id}-shift`}>Shift</Label>
            <NativeSelect id={`${id}-shift`} name="shift" defaultValue={current?.shift_id ?? current?.shift ?? "Day"}><ShiftOptions shifts={shifts} current={current?.shift_id} plain /></NativeSelect>
          </div>
        )}
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-role`}>Role for the day</Label>
          <NativeSelect id={`${id}-role`} name="role_id" defaultValue={current?.role_id ?? ""}>
            <option value="">{ownTrade ? `Own trade (${ownTrade})` : "Own trade of each worker"}</option>
            {trades.filter((t) => t.is_active || t.id === current?.role_id).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-package`}>Package</Label>
          <NativeSelect id={`${id}-package`} name="package_id" required value={pkg} onChange={(e) => { setPkg(e.target.value); setArea(""); }}>
            <option value="">Choose package</option>
            {packages.filter((x) => x.is_active || x.id === current?.package_id).map((x) => <option key={x.id} value={x.id}>{x.site ?? NO_SITE} &gt; {x.name}</option>)}
          </NativeSelect>
        </div>
        <div className="space-y-1.5">
          <Label htmlFor={`${id}-area`}>Sub-package</Label>
          <NativeSelect id={`${id}-area`} name="sub_package_id" value={area} disabled={!pkg} onChange={(e) => setArea(e.target.value)}>
            <option value="">Any area</option>
            {areas.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </NativeSelect>
          {!pkg && <input type="hidden" name="sub_package_id" value="" />}
        </div>
      </div>
      <Field label="Contact person" name="contact" maxLength={120} defaultValue={current?.contact ?? ""} hint={usual ? `Leave empty for ${usual}.` : "Leave empty to use the one in the package's briefing."} />
      {note && <Field label="Note for the worker" name="note" maxLength={300} defaultValue={current?.note ?? ""} hint="Optional. It is not copied to other days." />}
    </>
  );
}

type AssignProps = Props & {
  leave: Set<string>;
  fixed?: string[];
  second?: boolean;
  placed: string[];
  pending: boolean;
  onClose: () => void;
  onSubmit: (workers: string[], place: Record<string, string>, second: boolean) => void;
};
function AssignDialog({ workers, leave, fixed, second = false, placed, pending, onClose, onSubmit, ...lists }: AssignProps) {
  const [picked, setPicked] = useState<string[]>(fixed ?? []);
  const [keep, setKeep] = useState(second);
  const [search, setSearch] = useState("");
  const [ofTrades, setOfTrades] = useState<string[]>([]);
  const [ofPackages, setOfPackages] = useState<string[]>([]);
  const [free, setFree] = useState(true);
  const term = search.trim().toLowerCase();
  const shown = fixed ? [] : workers.filter(
    (w) =>
      [w.full_name, w.worker_code].some((v) => v.toLowerCase().includes(term)) &&
      (ofTrades.length === 0 || ofTrades.includes(w.trade ?? "")) &&
      (ofPackages.length === 0 || w.packages.some((c) => ofPackages.includes(c))) &&
      (!free || !(placed.includes(w.id) || leave.has(w.id)) || picked.includes(w.id)),
  );
  const all = shown.length > 0 && shown.every((w) => picked.includes(w.id));
  const moved = picked.filter((w) => placed.includes(w)).length;
  const away = picked.filter((w) => leave.has(w)).length;
  const only = fixed?.length === 1 ? workers.find((w) => w.id === fixed[0]) : undefined;
  return (
    <FormDialog
      wide title={second && only ? `Second place for ${only.full_name}` : fixed ? `Move ${people(fixed.length)}` : `Assign workers, ${formatDay(lists.day)}`}
      submitLabel={fixed ? "Save" : `Assign ${people(picked.length)}`} disabled={picked.length === 0} pending={pending} onClose={onClose}
      onSubmit={(v) => onSubmit(picked, v, keep)}
    >
      {!fixed && (
        <div className="space-y-3">
          <div className="flex flex-wrap items-end gap-3">
            <Input type="search" aria-label="Find a worker to assign" placeholder="Find name or ID" className="w-52" value={search} onChange={(e) => setSearch(e.target.value)} />
            <MultiSelect label="Trade" all="All trades" className={SHORT} options={lists.trades.map((t) => named(t.name))} value={ofTrades} onChange={setOfTrades} />
            <MultiSelect label="Own package" all="All packages" className={SHORT} options={lists.packages.map((x) => ({ value: x.code, label: x.name }))} value={ofPackages} onChange={setOfPackages} />
          </div>
          <label className="flex min-h-8 items-center gap-2.5"><input type="checkbox" className={BOX} checked={free} onChange={(e) => setFree(e.target.checked)} /> Only those without a place and not on leave</label>
          <div className="overflow-hidden rounded-lg border">
            <label className="flex min-h-10 items-center gap-2.5 border-b bg-muted px-3 font-medium">
              <input
                type="checkbox" className={BOX} checked={all} disabled={shown.length === 0}
                onChange={() => setPicked(all ? picked.filter((x) => !shown.some((w) => w.id === x)) : [...new Set([...picked, ...shown.map((w) => w.id)])])}
              />
              Everyone shown ({shown.length})
            </label>
            <ul className="h-52 overflow-y-auto">
              {shown.length === 0 && <li className="p-3 text-muted-foreground">Nobody matches.</li>}
              {shown.map((w) => (
                <li key={w.id}>
                  <label className="flex min-h-10 cursor-pointer items-center gap-2.5 px-3 hover:bg-muted">
                    <input type="checkbox" className={BOX} checked={picked.includes(w.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, w.id] : picked.filter((x) => x !== w.id))} />
                    <span className="min-w-0 flex-1">{w.full_name} <span className="text-muted-foreground">{w.worker_code}{w.trade && `, ${w.trade}`}</span></span>
                    {leave.has(w.id) && <Badge variant="outline" className={BAD}>On leave</Badge>}
                    {placed.includes(w.id) && <Badge variant="outline">Has a place</Badge>}
                  </label>
                </li>
              ))}
            </ul>
          </div>
        </div>
      )}
      <PlaceFields {...lists} ownTrade={only?.trade} />
      {away > 0 && <p role="status" className="font-medium text-destructive">{people(away)} chosen here {away === 1 ? "is" : "are"} on approved leave this day.</p>}
      {moved > 0 && !second && (
        <label className="flex items-start gap-2.5">
          <input type="checkbox" className={cn(BOX, "mt-0.5")} checked={keep} onChange={(e) => setKeep(e.target.checked)} />
          <span>Keep the place they already have, and add this as a second one. Otherwise {moved === 1 ? "1 worker moves" : `${moved} workers move`} here.</span>
        </label>
      )}
    </FormDialog>
  );
}

function CopyDialog({ day, today, pending, onClose, onSubmit }: { day: string; today: string; pending: boolean; onClose: () => void; onSubmit: (pairs: { from: string; to: string }[]) => void }) {
  const [kind, setKind] = useState("yesterday");
  const monday = mondayOf(day);
  const daysOfWeek = Array.from({ length: 7 }, (_, i) => addDays(monday, i)).filter((d) => d >= today);
  const choices = [
    { value: "yesterday", label: `The day before, ${formatDay(addDays(day, -1))}` },
    { value: "week", label: `The same day last week, ${formatDay(addDays(day, -7))}` },
    { value: "all", label: `All of last week, to the days of this week (${formatDay(daysOfWeek[0])} to ${formatDay(daysOfWeek.at(-1)!)})` },
    { value: "other", label: "Another day" },
  ];
  return (
    <FormDialog
      title={`Copy to ${kind === "all" ? "this week" : formatDay(day)}`} submitLabel="Copy" pending={pending} onClose={onClose}
      description="Workers who already have a place stay as they are. People on approved leave are left out. Nobody is told until you publish."
      onSubmit={(v) => {
        if (kind === "all") onSubmit(daysOfWeek.map((to) => ({ from: addDays(to, -7), to })));
        else onSubmit([{ from: kind === "yesterday" ? addDays(day, -1) : kind === "week" ? addDays(day, -7) : v.from, to: day }]);
      }}
    >
      <Radios label="Copy from" name="kind" choices={choices} value={kind} onChange={setKind} />
      {kind === "other" && <Field label="Day to copy" name="from" type="date" required />}
    </FormDialog>
  );
}

type PublishProps = { day: string; toPublish: number; later: Props["week"]; pending: boolean; onClose: () => void; onSubmit: (days: string[]) => void };
function PublishDialog({ day, toPublish, later, pending, onClose, onSubmit }: PublishProps) {
  const [kind, setKind] = useState(toPublish > 0 ? "day" : "week");
  const choices = [
    ...(toPublish > 0 ? [{ value: "day", label: `${formatDay(day)} only: ${people(toPublish)}` }] : []),
    ...(later.some((d) => d.day !== day) ? [{ value: "week", label: `Every day of this week with changes: ${later.map((d) => `${formatDay(d.day)} (${d.to_publish})`).join(", ")}` }] : []),
  ];
  return (
    <FormDialog
      title="Publish the roster?" submitLabel="Publish" pendingLabel="Publishing…" pending={pending} onClose={onClose}
      description="Only workers whose day is new or changed are told. They are asked to read it, and get a message on their phone if they turned on reminders."
      onSubmit={() => onSubmit(kind === "day" ? [day] : later.map((d) => d.day))}
    >
      <Radios label="Publish" name="kind" choices={choices} value={kind} onChange={setKind} />
    </FormDialog>
  );
}

export function Radios({ label, name, choices, value, onChange }: { label: string; name: string; choices: { value: string; label: string }[]; value: string; onChange: (value: string) => void }) {
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 font-medium">{label}</legend>
      {choices.map((c) => (
        <label key={c.value} className="flex min-h-9 cursor-pointer items-center gap-2.5">
          <input type="radio" name={name} value={c.value} className={BOX} checked={value === c.value} onChange={() => onChange(c.value)} /> {c.label}
        </label>
      ))}
    </fieldset>
  );
}
