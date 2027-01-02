"use client";

import { ArrowLeftRight, CalendarSync, ChevronLeft, ChevronRight, Download, FastForward, Send, Square, TriangleAlert, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import type { RosterWorker } from "@/app/admin/(dashboard)/roster/page";
import { fillPatterns, publishRoster, saveRosterDays, stopPattern } from "@/app/admin/roster-actions";
import { CompanyFilter, useAccess } from "@/components/admin/access";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { type Lists, shiftName } from "@/components/admin/roster-manager";
import { PatternDialog, DayDialog, SwapDialog } from "@/components/admin/roster-plan-dialogs";
import { ExportDialog, UploadDialog } from "@/components/admin/roster-excel";
import { RosterViews } from "@/components/admin/roster-views";
import { useAction } from "@/components/admin/use-action";
import { Button, buttonVariants } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ofCompanies } from "@/lib/companies";
import type { GridDay, PackageBriefing, RosterPattern } from "@/lib/database.types";
import { addDays, formatDay } from "@/lib/dates";
import { mondayOf } from "@/lib/roster";
import { dayCode, type DayToSave, type WorkerDays } from "@/lib/roster-plan";
import { cn } from "@/lib/utils";

type Props = Lists & {
  /** A Monday. Two weeks are shown. */
  from: string;
  today: string;
  grid: Record<string, WorkerDays>;
  warnings: Record<string, string[]>;
  week: { day: string; workers: number; to_publish: number }[];
  leave: { worker_id: string; from: string; to: string }[];
  workers: RosterWorker[];
  patterns: RosterPattern[];
  following: { worker_id: string; pattern_id: string; from_day: string; filled_to: string }[];
  briefings: PackageBriefing[];
};
type DialogState =
  | { name: "pattern" | "fill" | "stop" | "swap" | "export" | "upload" | "publish" }
  | { name: "day"; worker: RosterWorker; day: string }
  | null;

/** As far ahead as the roster goes, and as far as workers see it. */
const AHEAD = 92;
const SEEN = 31;
const PER_PAGE = 50;
const BOX = "size-4 shrink-0 accent-primary";
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;
const SHOW = { pattern: "Follows a pattern", none: "Without a pattern", warning: "Hour limits to check", empty: "With empty days" } as const;

export function RosterPlanner(p: Props) {
  const { from, today, grid, warnings, workers, packages, trades, patterns } = p;
  const { pending, run } = useAction();
  const { allCompanies } = useAccess();
  const [open, setOpen] = useState<DialogState>(null);
  const [ticked, setTicked] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [inCompanies, setInCompanies] = useState<string[]>([]);
  const [inPackages, setInPackages] = useState<string[]>([]);
  const [ofTrades, setOfTrades] = useState<string[]>([]);
  const [show, setShow] = useState<string[]>([]);
  const [page, setPage] = useState(0);
  const close = () => setOpen(null);
  const last = addDays(today, AHEAD);
  const days = Array.from({ length: 14 }, (_, i) => addDays(from, i));
  const pattern = new Map(p.following.map((f) => [f.worker_id, f]));
  const away = (worker: string, day: string) => p.leave.some((l) => l.worker_id === worker && l.from <= day && l.to >= day);

  const term = search.trim().toLowerCase();
  const is: Record<string, (w: RosterWorker) => boolean> = {
    pattern: (w) => pattern.has(w.id),
    none: (w) => !pattern.has(w.id),
    warning: (w) => w.id in warnings,
    empty: (w) => days.some((d) => d >= today && !grid[w.id]?.[d] && !away(w.id, d)),
  };
  const matching = workers.filter(
    (w) =>
      ofCompanies(w, inCompanies) &&
      [w.full_name, w.worker_code].some((v) => v.toLowerCase().includes(term)) &&
      (ofTrades.length === 0 || ofTrades.includes(w.trade ?? "")) &&
      // The places on the screen, or the worker's own packages.
      (inPackages.length === 0 || w.packages.some((c) => inPackages.includes(c)) || days.some((d) => grid[w.id]?.[d]?.places?.some((x) => inPackages.includes(packages.find((k) => k.id === x.package_id)?.code ?? "")))) &&
      (show.length === 0 || show.some((s) => is[s](w))),
  );
  const pages = Math.max(1, Math.ceil(matching.length / PER_PAGE));
  const at = Math.min(page, pages - 1);
  const shown = matching.slice(at * PER_PAGE, (at + 1) * PER_PAGE);
  const filter = <T,>(set: (v: T) => void) => (v: T) => {
    set(v);
    setPage(0);
  };
  // Someone who was ticked and then filtered out is still meant.
  const chosen = workers.filter((w) => ticked.includes(w.id));
  const all = matching.length > 0 && matching.every((w) => ticked.includes(w.id));
  const following = chosen.filter((w) => pattern.has(w.id));
  const done = () => {
    close();
    setTicked([]);
  };
  const save = (changes: DayToSave[], words: string) => run(() => saveRosterDays(changes), words, done);
  const toPublish = p.week.filter((d) => d.to_publish > 0 && d.day >= today);

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Roster</h1>
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" onClick={() => setOpen({ name: "export" })}><Download aria-hidden /> Excel file</Button>
          <Button variant="outline" onClick={() => setOpen({ name: "upload" })}><Upload aria-hidden /> Upload Excel</Button>
          <Button onClick={() => setOpen({ name: "publish" })}><Send aria-hidden /> Publish</Button>
        </div>
      </div>
      <RosterViews current="plan" />
      <div className="flex flex-wrap items-center gap-2">
        <Go to={addDays(from, -7)} label="Week before"><ChevronLeft aria-hidden /></Go>
        <p className="font-semibold">{formatDay(from)} to {formatDay(days[13])}</p>
        <Go to={addDays(from, 7)} label="Week after"><ChevronRight aria-hidden /></Go>
        {from !== mondayOf(today) && <Link href="/admin/roster/plan" className={buttonVariants({ variant: "outline", size: "sm" })}>This week</Link>}
        {toPublish.length > 0 && <p className="font-medium text-destructive">Not published yet: {toPublish.map((d) => `${formatDay(d.day)} (${d.to_publish})`).slice(0, 4).join(", ")}{toPublish.length > 4 && ` and ${toPublish.length - 4} more days`}</p>}
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-52" value={search} onChange={(e) => filter(setSearch)(e.target.value)} />
        <CompanyFilter className={SHORT} value={inCompanies} onChange={filter(setInCompanies)} orNone={allCompanies} />
        <MultiSelect label="Package" all="All packages" className={SHORT} options={packages.map((x) => ({ value: x.code, label: x.name }))} value={inPackages} onChange={filter(setInPackages)} />
        <MultiSelect label="Trade" all="All trades" className={SHORT} options={trades.map((t) => named(t.name))} value={ofTrades} onChange={filter(setOfTrades)} />
        <MultiSelect label="Show" all="Everyone" className={SHORT} options={Object.entries(SHOW).map(([value, label]) => ({ value, label }))} value={show} onChange={filter(setShow)} />
      </div>

      <div className="flex min-h-9 flex-wrap items-center gap-2">
        {chosen.length === 0 ? (
          <p className="text-muted-foreground">Tick workers to give them a pattern or to swap two of them. Press a day to change it.</p>
        ) : (
          <>
            <p className="font-medium">{people(chosen.length)} ticked</p>
            <Button size="sm" onClick={() => setOpen({ name: "pattern" })}><CalendarSync aria-hidden /> Give a pattern</Button>
            {following.length > 0 && <Button size="sm" variant="outline" onClick={() => setOpen({ name: "fill" })}><FastForward aria-hidden /> Fill further</Button>}
            {following.length > 0 && <Button size="sm" variant="outline" onClick={() => setOpen({ name: "stop" })}><Square aria-hidden /> Stop the pattern</Button>}
            {chosen.length === 2 && <Button size="sm" variant="outline" onClick={() => setOpen({ name: "swap" })}><ArrowLeftRight aria-hidden /> Swap these two</Button>}
            <Button size="sm" variant="ghost" onClick={() => setTicked([])}>Untick all</Button>
          </>
        )}
      </div>

      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10">
                <input type="checkbox" className={BOX} aria-label="Tick everyone who matches" checked={all} disabled={matching.length === 0}
                  onChange={() => setTicked(all ? ticked.filter((x) => !matching.some((w) => w.id === x)) : [...new Set([...ticked, ...matching.map((w) => w.id)])])} />
              </TableHead>
              <TableHead className="sticky left-0 z-10 min-w-36 bg-card sm:min-w-56">Worker ({matching.length})</TableHead>
              {days.map((d, i) => (
                <TableHead key={d} className={cn("min-w-24 px-1 text-center", i === 7 && "border-l", d === today && "bg-muted font-semibold text-foreground")}>{formatDay(d)}</TableHead>
              ))}
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.length === 0 && <TableRow><TableCell colSpan={16} className="h-24 text-center text-base text-muted-foreground">No workers match.</TableCell></TableRow>}
            {shown.map((w) => {
              const follows = pattern.get(w.id);
              return (
                <TableRow key={w.id}>
                  <TableCell><input type="checkbox" className={BOX} aria-label={`Tick ${w.full_name}`} checked={ticked.includes(w.id)} onChange={(e) => setTicked(e.target.checked ? [...ticked, w.id] : ticked.filter((x) => x !== w.id))} /></TableCell>
                  <TableCell className="sticky left-0 z-10 max-w-36 bg-card sm:max-w-64 align-top whitespace-normal">
                    <p className="font-medium">{w.full_name}</p>
                    <p className="text-xs text-muted-foreground">{[w.worker_code, w.trade].filter(Boolean).join(", ")}</p>
                    {follows && <p className="text-xs text-muted-foreground">{patterns.find((x) => x.id === follows.pattern_id)?.name}, filled to {formatDay(follows.filled_to)}</p>}
                    {warnings[w.id] && (
                      <details className="text-xs text-destructive">
                        <summary className="cursor-pointer font-medium"><TriangleAlert aria-hidden className="mr-1 inline size-3.5" />Hour limits: {warnings[w.id].length}</summary>
                        <ul className="list-disc pl-4">{warnings[w.id].map((t) => <li key={t}>{t}</li>)}</ul>
                      </details>
                    )}
                  </TableCell>
                  {days.map((d, i) => (
                    <TableCell key={d} className={cn("p-1 align-top", i === 7 && "border-l")}>
                      <Cell
                        day={grid[w.id]?.[d]} lists={p} leave={away(w.id, d)} byHand={Boolean(follows && d >= follows.from_day && d <= follows.filled_to && grid[w.id]?.[d] && !grid[w.id][d].by_pattern)}
                        label={`${w.full_name}, ${formatDay(d)}`} disabled={d < today || d > last} onClick={() => setOpen({ name: "day", worker: w, day: d })}
                      />
                    </TableCell>
                  ))}
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-sm text-muted-foreground">A dot marks a day that was changed by hand. Filling the pattern again leaves it as it is.</p>
        {pages > 1 && (
          <div className="flex items-center gap-2">
            <Button variant="outline" size="sm" disabled={at === 0} onClick={() => setPage(at - 1)}>Previous</Button>
            <span className="text-sm">Page {at + 1} of {pages}</span>
            <Button variant="outline" size="sm" disabled={at === pages - 1} onClick={() => setPage(at + 1)}>Next</Button>
          </div>
        )}
      </div>

      {open?.name === "day" && (
        <DayDialog
          {...p} worker={open.worker} day={open.day} last={last} days={grid[open.worker.id] ?? {}} follows={pattern.has(open.worker.id)} pending={pending} onClose={close}
          onSave={(changes, words) => run(() => saveRosterDays(changes), words, close)}
        />
      )}
      {open?.name === "pattern" && <PatternDialog {...p} chosen={chosen} last={last} onClose={close} onDone={done} />}
      {open?.name === "swap" && chosen.length === 2 && <SwapDialog a={chosen[0]} b={chosen[1]} {...p} last={last} pending={pending} onClose={close} onSave={save} />}
      {open?.name === "fill" && (
        <FormDialog
          title={`Fill the pattern of ${people(following.length)} further`} submitLabel="Fill" pendingLabel="Filling…" pending={pending} onClose={close}
          description="From today. Days that were changed by hand, days with another place and approved leave stay as they are."
          onSubmit={(v) => run(() => fillPatterns(following.map((w) => w.id), v.to), null, done)}
        >
          <Field label="Up to" name="to" type="date" required min={today} max={last} defaultValue={last} />
        </FormDialog>
      )}
      {open?.name === "stop" && (
        <FormDialog
          title={`Stop the pattern of ${people(following.length)}?`} submitLabel="Stop" destructive pending={pending} onClose={close}
          description="The days that the pattern filled are taken off from this day on. Days that were changed by hand stay."
          onSubmit={(v) => run(() => stopPattern(following.map((w) => w.id), v.from), "Pattern stopped. Publish to tell the workers.", done)}
        >
          <Field label="First day without the pattern" name="from" type="date" required min={today} max={last} defaultValue={today} />
        </FormDialog>
      )}
      {open?.name === "export" && <ExportDialog workers={matching} everyone={workers} lists={p} from={from < today ? today : from} to={days[13] < today ? today : days[13]} onClose={close} />}
      {open?.name === "upload" && <UploadDialog workers={workers} lists={p} today={today} last={last} onClose={close} />}
      {open?.name === "publish" && (
        <FormDialog
          title="Publish the roster?" submitLabel="Publish" pendingLabel="Publishing…" pending={pending} onClose={close}
          description={`From today up to the day you choose. Only workers whose days are new or changed are told. Workers see up to ${SEEN} days ahead, so later days can wait.`}
          onSubmit={(v) => {
            const list: string[] = [];
            for (let d = today; d <= v.to; d = addDays(d, 1)) list.push(d);
            run(() => publishRoster(list), null, close);
          }}
        >
          <Field label="Up to" name="to" type="date" required min={today} max={addDays(today, SEEN)} defaultValue={days[13] < today ? today : days[13] > addDays(today, SEEN) ? addDays(today, SEEN) : days[13]} />
        </FormDialog>
      )}
    </>
  );
}

const Go = ({ to, label, children }: { to: string; label: string; children: React.ReactNode }) => (
  <Link href={`/admin/roster/plan?from=${to}`} aria-label={label} title={label} className={buttonVariants({ variant: "outline", size: "icon" })}>{children}</Link>
);

type CellProps = { day?: GridDay; lists: Lists; leave: boolean; byHand: boolean; label: string; disabled: boolean; onClick: () => void };
function Cell({ day, lists, leave, byHand, label, disabled, onClick }: CellProps) {
  const code = dayCode(day, lists);
  const night = day?.places?.some((x) => x.shift === "Night");
  const details = day?.places?.map((x) => [shiftName(x, lists.shifts), lists.packages.find((k) => k.id === x.package_id)?.name, lists.subPackages.find((k) => k.id === x.sub_package_id)?.name].filter(Boolean).join(", ")).join("; ");
  const words = [details ?? (day?.off === "Rest" ? "Rest day" : day?.off ? "Day off" : null), leave && "on approved leave", byHand && "changed by hand"].filter(Boolean).join(", ") || "nothing planned";
  return (
    <button
      type="button" disabled={disabled} onClick={onClick} aria-label={`${label}: ${words}`} title={words}
      className={cn(
        "relative flex min-h-11 w-full flex-col items-center justify-center rounded-md border px-1 py-0.5 text-center text-xs leading-tight break-words whitespace-normal outline-none focus-visible:ring-3 focus-visible:ring-ring enabled:hover:border-foreground disabled:opacity-60",
        day?.places ? (night ? "border-transparent bg-foreground text-background" : GOOD) : day?.off ? "border-transparent bg-muted text-muted-foreground" : "border-dashed",
      )}
    >
      {code.split("; ").map((c) => {
        const [shift, ...place] = c.split(" / ");
        return <span key={c}><span className="font-semibold">{shift}</span>{place.length > 0 && <span className="block">{place.join(" / ")}</span>}</span>;
      })}
      {leave && <span className="font-medium">Leave</span>}
      {byHand && <span aria-hidden className="absolute top-1 right-1 size-1.5 rounded-full bg-current" />}
    </button>
  );
}
