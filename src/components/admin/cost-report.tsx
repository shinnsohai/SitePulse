"use client";

import { Pencil, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { type ReactNode, useMemo, useState } from "react";
import { setClaimRole } from "@/app/admin/claim-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MonthLinks } from "@/components/admin/month-links";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { Choice, ExcelDownload } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { difference, type Group, GROUPS, hoursOf, nameIn, NO_SHEET, type Problem, PROBLEMS, type ReportRow, type Total, totalOf, totalsBy } from "@/lib/claims";
import { reportSheets } from "@/lib/claims-excel";
import { formatDate, formatDay, monthName } from "@/lib/dates";
import { money } from "@/lib/pay";
import { cn } from "@/lib/utils";

type Props = { rows: ReportRow[]; month: string; /** The last day in the report. Null: no day is over yet. */ until: string | null; roles: { id: string; name: string; is_active: boolean }[]; search: string };
const FILTERS = ["site", "package", "role", "client", "sheet", "company"] as const;
const LABELS = { site: ["Site", "All sites"], package: ["Package", "All packages"], role: ["Role", "All roles"], client: ["Client", "All clients"], sheet: ["Claim sheet", "All claim sheets"], company: ["Worker's company", "All companies"] } as const;
const PER_PAGE = 50;
/** Where to put right what is missing. */
const FIX: Record<Problem, [string, string]> = {
  hours: ["/admin/timecards", "Settle them in Timecards"], sheet: ["/admin/claims/rates", "Choose the claim sheet"], price: ["/admin/claims/rates", "Enter the price"], pay: ["/admin/pay/workers", "Enter the pay"],
};
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString("en-SG");
const count = (n: number, one: string) => `${n.toLocaleString("en-SG")} ${one}${n === 1 ? "" : "s"}`;

export function CostReport({ rows, month, until, roles, search: first }: Props) {
  const [view, setView] = useState<Group | "days">("days");
  const [search, setSearch] = useState(first);
  const [chosen, setChosen] = useState<Record<(typeof FILTERS)[number], string[]>>({ site: [], package: [], role: [], client: [], sheet: [], company: [] });
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [problem, setProblem] = useState<Problem | null>(null);
  const [limit, setLimit] = useState(PER_PAGE);
  const [editing, setEditing] = useState<ReportRow | null>(null);

  const shown = useMemo(() => {
    const term = search.trim().toLowerCase();
    return rows.filter((r) => nameIn(r, "worker").toLowerCase().includes(term) && (!from || r.day >= from) && (!to || r.day <= to) && FILTERS.every((f) => chosen[f].length === 0 || chosen[f].includes(r[f])));
  }, [rows, search, from, to, chosen]);
  const total = useMemo(() => totalOf(shown), [shown]);
  const days = useMemo(() => shown.filter((r) => !problem || r.problems.includes(problem)).sort((a, b) => b.day.localeCompare(a.day) || a.worker.localeCompare(b.worker, "en", { numeric: true })), [shown, problem]);
  const totals = useMemo(() => (view === "days" ? [] : totalsBy(shown, view)), [shown, view]);
  const problems = (Object.keys(PROBLEMS) as Problem[]).map((p) => ({ p, n: shown.filter((r) => r.problems.includes(p)).length })).filter((x) => x.n > 0);
  const options = useMemo(() => Object.fromEntries(FILTERS.map((f) => [f, [...new Set(rows.map((r) => r[f]))].sort((a, b) => a.localeCompare(b, "en", { numeric: true })).map(named)])), [rows]);
  const show = (v: typeof view) => { setView(v); setProblem(null); setLimit(PER_PAGE); };
  /** From a total to its days. */
  const open = (t: Total) => {
    if (view === "worker") setSearch(t.name);
    else if (view !== "days") setChosen({ ...chosen, [view]: [t.name] });
    show("days");
  };
  const narrowed = search || from || to || FILTERS.some((f) => chosen[f].length > 0);
  const list = view === "days" ? days : totals;

  return (
    <>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <p className="max-w-3xl text-muted-foreground">
          What was claimed for each worker on each day, and what they cost. {until && `Up to ${formatDate(until)}. `}Hours come from the timecards and can still change until a month is approved.
        </p>
        <MonthLinks month={month} path="/admin/claims" />
      </div>
      {!until ? <p className="rounded-xl border bg-card px-5 py-8 text-center text-muted-foreground">No day of {monthName(month)} can be shown. The report starts with December 2026, and each day comes in the day after.</p> : (
        <>
          <div className="flex flex-wrap items-end gap-3">
            <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
            <div className="w-40"><Field label="From" type="date" min={`${month}-01`} max={until} value={from} onChange={(e) => setFrom(e.target.value)} /></div>
            <div className="w-40"><Field label="To" type="date" min={from || `${month}-01`} max={until} value={to} onChange={(e) => setTo(e.target.value)} /></div>
            {FILTERS.map((f) => <MultiSelect key={f} label={LABELS[f][0]} all={LABELS[f][1]} className={SHORT} options={options[f]} value={chosen[f]} onChange={(v) => setChosen({ ...chosen, [f]: v })} />)}
            {narrowed && <Button variant="ghost" onClick={() => { setSearch(""); setFrom(""); setTo(""); setChosen({ site: [], package: [], role: [], client: [], sheet: [], company: [] }); }}>Clear</Button>}
            <ExcelDownload name={`cost-report-${month}`} of="worker" count={total.workers} disabled={shown.length === 0} sheets={() => reportSheets(shown)} />
          </div>

          <dl className="grid grid-cols-2 gap-3 lg:grid-cols-4">
            <Tile name="Claimed" value={money(total.claimed)} note={`${count(total.workers, "worker")}, ${num(total.hours)} hours`} />
            <Tile name="Pay" value={money(total.pay)} note="Before deductions" />
            <Tile name="Company cost" value={money(total.cost)} note="Levy, dormitory, insurance" />
            <Tile name="Difference" value={money(total.difference)} note="Claimed, less pay and company cost" bad={total.difference < 0} />
          </dl>

          {total.missing > 0 && (
            <section aria-label="Left out" className="space-y-2 rounded-xl border border-caution bg-card p-4 text-sm">
              <p className="flex items-center gap-2 font-semibold"><TriangleAlert aria-hidden className="size-4 shrink-0" /> {count(total.missing, "row")} of {num(shown.length)} {total.missing === 1 ? "is" : "are"} not in the money above, because something is missing</p>
              <ul className="flex flex-wrap gap-x-6 gap-y-2">
                {problems.map(({ p, n }) => (
                  <li key={p} className="flex items-center gap-2">
                    <Button variant={problem === p ? "default" : "outline"} size="sm" aria-pressed={problem === p} onClick={() => { const next = problem === p ? null : p; show("days"); setProblem(next); }}>{PROBLEMS[p]}: {num(n)}</Button>
                    <Link href={p === "hours" ? `${FIX[p][0]}?month=${month}` : FIX[p][0]} className="underline underline-offset-4">{FIX[p][1]}</Link>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <div role="group" aria-label="Add up by" className="flex flex-wrap gap-1 rounded-3xl border bg-card p-1">
            {(["days", ...Object.keys(GROUPS)] as (Group | "days")[]).map((v) => (
              <button
                key={v} type="button" aria-pressed={view === v} onClick={() => show(v)}
                className={cn("h-9 rounded-full px-4 text-sm font-medium outline-none focus-visible:ring-3 focus-visible:ring-ring", view === v ? "bg-primary text-primary-foreground" : "text-muted-foreground hover:bg-muted hover:text-foreground")}
              >
                {v === "days" ? "Every day" : GROUPS[v]}
              </button>
            ))}
          </div>

          <div className="rounded-xl border bg-card">
            {view === "days" ? <Days rows={days.slice(0, limit)} onEdit={setEditing} /> : <Totals name={GROUPS[view]} list={totals.slice(0, limit)} onOpen={open} />}
            {list.length === 0 && <p className="px-5 py-8 text-center text-muted-foreground">Nothing to show.</p>}
            {list.length > limit && <div className="border-t p-3 text-center"><Button variant="outline" onClick={() => setLimit(limit + 200)}>Show more ({num(list.length - limit)} left)</Button></div>}
          </div>
          <ul className="max-w-3xl list-disc space-y-1 pl-5 text-sm text-muted-foreground">
            <li>A monthly salary is spread over the working days of the month. Monthly allowances and company costs are spread over the days worked.</li>
            <li>Paid MC, leave and public holidays have pay but no claim, so they show as a minus.</li>
            <li>A top-up to the minimum hours only counts once the month is over. The employer&apos;s CPF is not included.</li>
            <li>Claims follow the claim sheet of the package: the first hours of a day at the normal price, and the hours after that as overtime.</li>
            <li>&ldquo;Other&rdquo; hours of a timecard count at the normal rate.</li>
          </ul>
        </>
      )}
      {editing && <RoleDialog row={editing} roles={roles} onClose={() => setEditing(null)} />}
    </>
  );
}

const Tile = ({ name, value, note, bad }: { name: string; value: string; note: string; bad?: boolean }) => (
  <div className="rounded-xl border bg-card p-4">
    <dt className="text-sm text-muted-foreground">{name}</dt>
    <dd className={cn("text-lg font-semibold tabular-nums sm:text-2xl", bad && "text-destructive")}>{value}<span className="block text-xs font-normal text-muted-foreground">{note}</span></dd>
  </div>
);
const Money = ({ children: n, strong }: { children: number | null; strong?: boolean }) => (
  <TableCell className={cn("text-right tabular-nums", strong && "font-medium", strong && n !== null && n < -0.004 && "text-destructive")}>{n === null ? <span className="text-muted-foreground" aria-label="Missing">–</span> : money(n)}</TableCell>
);
const Right = ({ children }: { children: ReactNode }) => <TableHead className="text-right">{children}</TableHead>;

const Days = ({ rows, onEdit }: { rows: ReportRow[]; onEdit: (row: ReportRow) => void }) => (
  <Table>
    <TableHeader><TableRow><TableHead>Date</TableHead><TableHead>Worker</TableHead><TableHead>Package, site and client</TableHead><TableHead>Role claimed</TableHead><TableHead>Hours</TableHead><Right>Claimed</Right><Right>Pay</Right><Right>Company cost</Right><Right>Difference</Right></TableRow></TableHeader>
    <TableBody>
      {rows.map((r) => (
        <TableRow key={r.key}>
          <TableCell className="whitespace-nowrap">{formatDay(r.day)}</TableCell>
          <TableCell><p className="font-medium">{r.worker}</p>{r.code && <p className="text-muted-foreground">{r.code}, {r.company}</p>}</TableCell>
          {r.off ? <TableCell colSpan={2}><Badge variant="secondary">{r.off}</Badge></TableCell> : (
            <>
              <TableCell className="min-w-40 whitespace-normal">{r.package}<p className="text-muted-foreground">{[r.site, r.client, r.sheet !== NO_SHEET && r.sheet].filter(Boolean).join(", ")}</p></TableCell>
              <TableCell className="whitespace-nowrap">{r.role}<Button variant="ghost" size="sm" aria-label={`Change the role of ${r.worker} on ${formatDay(r.day)}`} onClick={() => onEdit(r)}><Pencil aria-hidden /></Button></TableCell>
            </>
          )}
          <TableCell className="tabular-nums">
            {hoursOf(r.hours) !== 0 && num(hoursOf(r.hours))}
            <p className="text-muted-foreground">{([["NT", r.hours.nt], ["OT", r.hours.ot], ["Bonus", r.hours.bonus], ["Other", r.hours.other]] as const).filter(([, h]) => h !== 0).map(([name, h]) => `${name} ${num(h)}`).join(", ")}</p>
            {r.problems.map((p) => <Badge key={p} variant="outline" className="mr-1">{PROBLEMS[p]}</Badge>)}
          </TableCell>
          <TableCell className="text-right tabular-nums">{r.claimed === null ? <span className="text-muted-foreground" aria-label="Missing">–</span> : money(r.claimed)}{r.parts.map((p) => <p key={`${p.kind} ${p.why}`} className="text-xs whitespace-nowrap text-muted-foreground">{num(p.hours)} h{p.kind === "ot" && " overtime"}{p.why && `, ${p.why}`}</p>)}</TableCell>
          <Money>{r.pay}</Money><Money>{r.cost}</Money><Money strong>{r.problems.length > 0 ? null : difference(r)}</Money>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

const Totals = ({ name, list, onOpen }: { name: string; list: Total[]; onOpen: (t: Total) => void }) => (
  <Table>
    <TableHeader><TableRow><TableHead>{name}</TableHead><Right>Workers</Right><Right>Days worked</Right><Right>Hours</Right><Right>Claimed</Right><Right>Pay</Right><Right>Company cost</Right><Right>Difference</Right></TableRow></TableHeader>
    <TableBody>
      {list.map((t) => (
        <TableRow key={t.name}>
          <TableCell>
            <button type="button" onClick={() => onOpen(t)} className="text-left font-medium underline-offset-4 outline-none hover:underline focus-visible:ring-3 focus-visible:ring-ring">{t.name}</button>
            {t.missing > 0 && <p className="text-muted-foreground">{count(t.missing, "row")} left out of the money</p>}
          </TableCell>
          <TableCell className="text-right tabular-nums">{num(t.workers)}</TableCell><TableCell className="text-right tabular-nums">{num(t.days)}</TableCell><TableCell className="text-right tabular-nums">{num(t.hours)}</TableCell>
          <Money>{t.claimed}</Money><Money>{t.pay}</Money><Money>{t.cost}</Money><Money strong>{t.difference}</Money>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

function RoleDialog({ row, roles, onClose }: { row: ReportRow; roles: Props["roles"]; onClose: () => void }) {
  const { pending, run } = useAction();
  const options = roles.filter((r) => r.is_active || r.name === row.role);
  return (
    <FormDialog
      title="Change the role claimed" submitLabel="Save" pending={pending} onClose={onClose}
      description={`${row.worker} (${row.code}), ${formatDay(row.day)} at ${row.package}. This is the role on the attendance record of this day only. Their pay does not change.`}
      onSubmit={(v) => run(() => setClaimRole(row.logs, v.role), "Role changed", onClose)}
    >
      <Choice label="Role" name="role" required defaultValue={options.find((r) => r.name === row.role)?.id ?? ""} options={{ ...(!options.some((r) => r.name === row.role) && { "": "Choose" }), ...Object.fromEntries(options.map((r) => [r.id, r.name])) }} />
    </FormDialog>
  );
}
