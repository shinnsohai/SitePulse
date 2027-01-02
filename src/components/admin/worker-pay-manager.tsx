"use client";

import { CalendarSync, Pencil, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { deleteWorkerPay, saveWorkerPay, swapRestDay } from "@/app/admin/pay-actions";
import { CompanyFilter } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect, SHORT } from "@/components/admin/multi-select";
import { Choice, ExcelDownload, ExcelUpload, LowPay, nextMonth, Tick } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { ofCompanies } from "@/lib/companies";
import type { CostGroup, PayItem } from "@/lib/database.types";
import { addDays, formatDate } from "@/lib/dates";
import { currentOr, FIRST_PAY_DAY, money, OWN_RATES, UNITS, WEEKDAYS } from "@/lib/pay";
import type { PayListWorker } from "@/lib/pay-data";
import { parseWorkersPay, payChanges, type PaySet, workerLowPay, workersSheets } from "@/lib/pay-excel";
import { type WorkerPayRow, workerPayRowSchema } from "@/lib/pay-schema";

type Props = { workers: PayListWorker[]; /** How many are not here, because a subcontractor pays them. */ ofSubs?: number; sets: PaySet[]; items: PayItem[]; groups?: CostGroup[]; today: string; search: string };
type DialogState = { name: "edit"; worker: PayListWorker } | { name: "swap" | "upload" } | null;
const NONE = "none";
const BOX = "size-4 shrink-0 accent-primary";
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;

export function WorkerPayManager({ workers, ofSubs = 0, sets, items, groups = [], today, search: first }: Props) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [search, setSearch] = useState(first);
  const [inSets, setInSets] = useState<string[]>([]);
  const [companies, setCompanies] = useState<string[]>([]);
  const [ticked, setTicked] = useState<string[]>([]);
  const close = () => setOpen(null);

  const term = search.trim().toLowerCase();
  const shown = workers.filter(
    (w) =>
      [w.worker_code, w.full_name].some((v) => v.toLowerCase().includes(term)) &&
      (companies.length === 0 || ofCompanies(w, companies)) &&
      (inSets.length === 0 || inSets.includes(currentOr(w.pays, today)?.set_id ?? NONE)),
  );
  const chosen = workers.filter((w) => ticked.includes(w.id));
  const all = shown.length > 0 && shown.every((w) => ticked.includes(w.id));
  const missing = workers.filter((w) => w.pays.length === 0).length;
  const undated = workers.filter((w) => !w.leave).length;
  const save = (rows: WorkerPayRow[], reason: string) => run(() => saveWorkerPay(rows, reason), null, close);

  return (
    <>
      <p className="max-w-3xl text-muted-foreground">
        The rule set, the rate and the pay items of each worker, and what their leave starts from.{" "}
        {missing > 0 && `${people(missing)} ${missing === 1 ? "has" : "have"} no pay yet. `}{undated > 0 && `The start date of ${people(undated)} is not entered yet, so they have no leave balance. `}{ofSubs > 0 && `${people(ofSubs)} of subcontractors ${ofSubs === 1 ? "is" : "are"} not listed: a subcontractor pays its workers itself.`}
      </p>
      <div className="flex flex-wrap items-end gap-3">
        <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="w-56" value={search} onChange={(e) => setSearch(e.target.value)} />
        <MultiSelect label="Rule set" all="All rule sets" className={SHORT} options={[...sets.map((s) => ({ value: s.id, label: s.name })), { value: NONE, label: "No pay yet" }]} value={inSets} onChange={setInSets} />
        <CompanyFilter className={SHORT} value={companies} onChange={setCompanies} />
        <ExcelDownload name="workers-pay" of="worker" count={shown.length} disabled={shown.length === 0} sheets={() => workersSheets(shown, sets, items, today, groups)} />
        <Button variant="outline" onClick={() => setOpen({ name: "upload" })}><Upload aria-hidden /> Upload Excel</Button>
        <Button variant="outline" disabled={chosen.length === 0} onClick={() => setOpen({ name: "swap" })}><CalendarSync aria-hidden /> Move a rest day{chosen.length > 0 && ` (${chosen.length})`}</Button>
      </div>
      <p role="status" className="text-sm text-muted-foreground">{shown.length} of {people(workers.length)} shown. Tick workers to move their rest day for one week.</p>
      <div className="rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10"><input type="checkbox" className={BOX} aria-label="Tick everyone shown" checked={all} onChange={() => setTicked(all ? ticked.filter((id) => !shown.some((w) => w.id === id)) : [...new Set([...ticked, ...shown.map((w) => w.id)])])} /></TableHead>
              <TableHead>Worker</TableHead><TableHead>Rule set</TableHead><TableHead>Rate</TableHead><TableHead>Own rates and pay items</TableHead><TableHead>Started work on</TableHead><TableHead />
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((w) => {
              const p = currentOr(w.pays, today);
              const set = sets.find((s) => s.id === p?.set_id);
              const later = w.pays.filter((x) => x.from_date > today && x.id !== p?.id).length;
              const extras = p ? [...OWN_RATES.filter((o) => p.own[o]).map((o) => `${o} ${p.own[o]}`), ...items.filter((i) => p.items[i.id]).map((i) => `${i.name} ${i.unit === "rate" ? `${p.items[i.id]} h` : money(Number(p.items[i.id]))}`), p.min_hours !== null && `At least ${Number(p.min_hours)} h`, p.rest_day && `Rests on ${p.rest_day}`, p.cpf && "CPF", groups.find((g) => g.id === p.group_id)?.name].filter(Boolean) : [];
              return (
                <TableRow key={w.id}>
                  <TableCell><input type="checkbox" className={BOX} aria-label={`Tick ${w.full_name}`} checked={ticked.includes(w.id)} onChange={() => setTicked(ticked.includes(w.id) ? ticked.filter((id) => id !== w.id) : [...ticked, w.id])} /></TableCell>
                  <TableCell><p className="font-medium">{w.full_name}</p><p className="text-muted-foreground">{w.worker_code}{w.trade && `, ${w.trade}`}</p></TableCell>
                  <TableCell>{set?.name ?? <Badge variant="outline">No pay yet</Badge>}{p && <p className="text-muted-foreground">From {formatDate(p.from_date)}{later > 0 && `, ${later} later ${later === 1 ? "change" : "changes"}`}</p>}</TableCell>
                  <TableCell className="tabular-nums">{p && `${money(Number(p.rate))} ${set?.basis === "month" ? "a month" : "an hour"}`}</TableCell>
                  <TableCell className="whitespace-normal">{extras.join(", ")}</TableCell>
                  <TableCell>{w.leave ? formatDate(w.leave.joined_on) : <span className="text-muted-foreground">Not entered</span>}</TableCell>
                  <TableCell className="text-right"><Button variant="outline" size="sm" aria-label={`Edit the pay of ${w.full_name}`} onClick={() => setOpen({ name: "edit", worker: w })}><Pencil aria-hidden /> Edit</Button></TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="px-5 py-8 text-center text-muted-foreground">No workers match.</p>}
      </div>

      {open?.name === "edit" && <PayDialog {...{ sets, items, groups, today, pending }} worker={workers.find((w) => w.id === open.worker.id) ?? open.worker} onClose={close} onSave={(row, reason) => save([row], reason)} />}
      {open?.name === "swap" && <SwapDialog workers={chosen} sets={sets} today={today} pending={pending} onClose={close} onSave={(from, to) => run(() => swapRestDay(chosen.map((w) => w.id), from, to), to ? `Rest day moved for ${people(chosen.length)}` : "The rest day is back on its own day", () => { close(); setTicked([]); })} />}
      {open?.name === "upload" && (
        <ExcelUpload
          title="Upload workers' pay" pending={pending} onClose={close}
          description="Download the Excel file here, fill it in, and upload it again. You see every change before it is saved. Workers who are not in the file stay as they are."
          read={(sheets) => {
            const parsed = parseWorkersPay(sheets, workers, sets, items, Number(today.slice(0, 4)), groups);
            const of = (row: WorkerPayRow) => workers.find((w) => w.id === row.worker_id)!;
            const changed = parsed.rows.map((row) => ({ row, name: `${of(row).full_name} (${of(row).worker_code})`, changes: payChanges(row, of(row), sets, items, groups) })).filter((c) => c.changes.length > 0);
            return {
              errors: parsed.errors, rows: changed.map((c) => c.row), changes: changed,
              warnings: changed.flatMap((c) => (c.row.pay ? workerLowPay(c.row.pay, sets).map((w) => `${c.name}. ${w}`) : [])),
              note: [changed.length > 0 && `${people(changed.length)} ${changed.length === 1 ? "changes" : "change"}.`, parsed.skipped > 0 && `${people(parsed.skipped)} without a rule set and start date ${parsed.skipped === 1 ? "is" : "are"} left alone.`].filter(Boolean).join(" ") || undefined,
            };
          }}
          onSave={(read, reason) => save(read.rows, reason)}
        />
      )}
    </>
  );
}

const shown = (v: number | string | null | undefined) => (v === null || v === undefined ? "" : String(Number(v)));
const number = (s: string | undefined) => (!s?.trim() ? null : Number(s));

function PayDialog({ worker: w, sets, items, groups, today, pending, onSave, onClose }: { worker: PayListWorker; sets: PaySet[]; items: PayItem[]; groups: CostGroup[]; today: string; pending: boolean; onSave: (row: WorkerPayRow, reason: string) => void; onClose: () => void }) {
  const { pending: deleting, run } = useAction();
  const old = currentOr(w.pays, today);
  const [setId, setSetId] = useState(old?.set_id ?? "");
  const [v, setV] = useState<Record<string, string>>({
    from: old ? (old.from_date > today ? old.from_date : nextMonth(today)) : `${today.slice(0, 7)}-01`, rate: shown(old?.rate), min_hours: shown(old?.min_hours), rest_day: old?.rest_day ?? "",
    ...Object.fromEntries(OWN_RATES.map((o) => [o, old?.own[o] ?? ""])), ...Object.fromEntries(items.map((i) => [i.id, shown(old?.items[i.id])])),
    joined_on: w.leave?.joined_on ?? "", annual_days: shown(w.leave?.annual_days), opening_year: shown(w.leave?.opening_year ?? Number(today.slice(0, 4))), carried: shown(w.leave?.carried ?? 0),
    annual_used: shown(w.leave?.annual_used ?? 0), sick_used: shown(w.leave?.sick_used ?? 0), hospital_used: shown(w.leave?.hospital_used ?? 0),
  });
  const [group, setGroup] = useState(old?.group_id ?? "");
  const [cpf, setCpf] = useState(old?.cpf ?? false);
  const [reason, setReason] = useState("");
  const [tried, setTried] = useState(false);
  const set = sets.find((s) => s.id === setId);
  const own = set && currentOr(set.versions, v.from || today)?.lines.map((l) => l.own);
  const field = (key: string, label: string, more: React.ComponentProps<"input"> & { hint?: string } = {}) => <Field label={label} inputMode="decimal" value={v[key]} onChange={(e) => setV({ ...v, [key]: e.target.value })} {...more} />;

  const parsed = workerPayRowSchema.safeParse({
    worker_id: w.id,
    pay: setId
      ? {
          from_date: v.from, set_id: setId, rate: number(v.rate), cpf, group_id: group || null, min_hours: number(v.min_hours), rest_day: v.rest_day || null,
          own: Object.fromEntries(OWN_RATES.filter((o) => v[o].trim()).map((o) => [o, v[o]])),
          items: Object.fromEntries(items.flatMap((i) => (number(v[i.id]) ? [[i.id, number(v[i.id])]] : Number.isNaN(number(v[i.id])) ? [[i.id, NaN]] : []))),
        }
      : null,
    leave: v.joined_on
      ? { joined_on: v.joined_on, annual_days: number(v.annual_days), opening_year: number(v.opening_year), carried: number(v.carried) ?? 0, annual_used: number(v.annual_used) ?? 0, sick_used: number(v.sick_used) ?? 0, hospital_used: number(v.hospital_used) ?? 0 }
      : null,
  });
  const warnings = parsed.success && parsed.data.pay ? workerLowPay(parsed.data.pay, sets) : [];
  const usable = sets.filter((s) => s.is_active || s.id === old?.set_id);
  const history = [...w.pays].sort((a, b) => b.from_date.localeCompare(a.from_date));
  return (
    <FormDialog
      wide title={`Pay of ${w.full_name} (${w.worker_code})`} submitLabel="Save" pending={pending} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (parsed.success) onSave(parsed.data, reason);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Choice label="Rule set" options={{ ...(!old && { "": "No pay yet" }), ...Object.fromEntries(usable.map((s) => [s.id, s.name])) }} value={setId} onChange={(e) => setSetId(e.target.value)} />
        {field("rate", set?.basis === "month" ? "Dollars a month" : "Dollars an hour", { disabled: !setId, required: Boolean(setId) })}
        {field("from", "This pay starts on", { type: "date", min: FIRST_PAY_DAY, required: Boolean(setId), disabled: !setId, hint: "Days before it keep the old pay." })}
      </div>
      {set && (
        <>
          <fieldset className="space-y-3">
            <legend className="mb-1 font-semibold">Only if it differs from the rules</legend>
            <p className="text-sm text-muted-foreground">Write 1.5x for a multiple of the rate, or 24.50 for dollars an hour. Empty: as in {set.name}.</p>
            <div className="grid gap-3 sm:grid-cols-4">
              {OWN_RATES.filter((o) => own?.includes(o) || v[o]).map((o) => <div key={o}>{field(o, `${o} rate`, { inputMode: "text" })}</div>)}
              {set.basis === "hour" && field("min_hours", "Minimum hours")}
              <Choice label="Weekly rest day" options={{ "": "As in the rules", ...Object.fromEntries(WEEKDAYS.map((d) => [d, d])) }} value={v.rest_day} onChange={(e) => setV({ ...v, rest_day: e.target.value })} />
            </div>
          </fieldset>
          {items.some((i) => i.is_active || v[i.id]) && (
            <fieldset className="space-y-3">
              <legend className="mb-1 font-semibold">Pay items</legend>
              <div className="grid gap-3 sm:grid-cols-3">
                {items.filter((i) => i.is_active || v[i.id]).map((i) => <div key={i.id}>{field(i.id, i.name, { hint: `${{ allowance: "", deduction: "Taken off: ", cost: "Company cost: " }[i.kind]}${i.unit === "rate" ? UNITS.rate : `$ ${UNITS[i.unit]}`}` })}</div>)}
              </div>
            </fieldset>
          )}
          <Choice label="Cost group" options={{ "": "None", ...Object.fromEntries(groups.map((g) => [g.id, g.name])) }} value={group} onChange={(e) => setGroup(e.target.value)} hint="What the worker costs the company each month. A company cost of their own above comes first." />
          <Tick label="CPF applies" checked={cpf} onChange={(e) => setCpf(e.target.checked)} hint="For Singaporeans and permanent residents. HR enters the amounts each month." />
        </>
      )}
      <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">Leave</legend>
        <div className="grid gap-3 sm:grid-cols-3">
          {field("joined_on", "Started work on", { type: "date", hint: "Leave is worked out from this day." })}
          {field("annual_days", "Annual leave days a year", { hint: "Only if the contract gives another number." })}
          {field("opening_year", "The next numbers are about the year", { inputMode: "numeric" })}
          {field("carried", "Days kept from the year before")}
          {field("annual_used", "Annual leave already used", { hint: "Only days that are not in Site Pulse." })}
          {field("sick_used", "MC already used")}
          {field("hospital_used", "Hospital leave already used")}
        </div>
      </fieldset>
      {history.length > 0 && (
        <details className="text-sm">
          <summary className="cursor-pointer font-medium">All pay of this worker ({history.length})</summary>
          <ul className="mt-2 divide-y rounded-lg border">
            {history.map((p) => (
              <li key={p.id} className="flex items-center justify-between gap-3 px-3 py-2">
                <span>From {formatDate(p.from_date)}: {money(Number(p.rate))}, {sets.find((s) => s.id === p.set_id)?.name}{p.saved_by_name && `, saved by ${p.saved_by_name}`}</span>
                {p.from_date > today && <Button type="button" variant="ghost" size="sm" disabled={deleting} aria-label={`Delete the pay from ${formatDate(p.from_date)}`} onClick={() => run(() => deleteWorkerPay(p.id), "Deleted. The pay before it stays", onClose)}><Trash2 aria-hidden /></Button>}
              </li>
            ))}
          </ul>
        </details>
      )}
      <LowPay warnings={warnings} reason={reason} onReason={setReason} />
      {tried && !parsed.success && <p role="alert" className="rounded-lg border border-destructive p-3 text-sm">{parsed.error.issues[0].message}</p>}
    </FormDialog>
  );
}

function SwapDialog({ workers, sets, today, pending, onSave, onClose }: { workers: PayListWorker[]; sets: PaySet[]; today: string; pending: boolean; onSave: (from: string, to: string | null) => void; onClose: () => void }) {
  const [from, setFrom] = useState("");
  const [back, setBack] = useState(false);
  const weekday = from && WEEKDAYS[new Date(`${from}T00:00:00Z`).getUTCDay()];
  const restOf = (w: PayListWorker) => {
    const p = currentOr(w.pays, from || today);
    const set = sets.find((s) => s.id === p?.set_id);
    return p?.rest_day ?? (set && currentOr(set.versions, from || today)?.settings.rest_day) ?? "Sunday";
  };
  const others = weekday ? workers.filter((w) => restOf(w) !== weekday) : [];
  return (
    <FormDialog
      title="Move a rest day" submitLabel="Save" pending={pending} disabled={others.length > 0} onClose={onClose}
      description={`For ${people(workers.length)}, in one week only. The new day is paid as a rest day, and the old one as a normal day.`}
      onSubmit={(v) => onSave(from, back ? null : v.to)}
    >
      <Field label="Rest day to move" type="date" required min={FIRST_PAY_DAY} value={from} onChange={(e) => setFrom(e.target.value)} />
      {others.length > 0 && <p role="alert" className="rounded-lg border border-destructive p-3 text-sm">{weekday} is not the rest day of {others.length === 1 ? others[0].full_name : people(others.length)}. Choose their own rest day, or untick them.</p>}
      {!back && <Field label="They rest on" name="to" type="date" required min={from ? addDays(from, -6) : undefined} max={from ? addDays(from, 6) : undefined} hint="At most 6 days before or after." />}
      <Tick label="Undo an earlier move instead" checked={back} onChange={(e) => setBack(e.target.checked)} />
    </FormDialog>
  );
}
