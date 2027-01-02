"use client";

import { Calculator, Copy, Pencil, Plus, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { deleteCostGroup, deletePayItem, deletePayRules, saveCostGroup, savePayRules, setPayRulesActive } from "@/app/admin/pay-actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { Choice, ExcelDownload, ExcelUpload, LowPay, nextMonth, Tick } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button, buttonVariants } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { CostGroup, CostGroupAmounts, PayItem, PayLine, PaySettings, PayVersion, Weekday } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { bandWords, currentOr, FIRST_PAY_DAY, lineWords, lowPay, money, NEW_LINES, NEW_SETTINGS, OWN_RATES, PAYS, UNITS, UNPAID, WEEKDAYS, WHENS } from "@/lib/pay";
import { parseRules, type PaySet, rulesChanges, rulesSheets } from "@/lib/pay-excel";
import { type CostGroupInput, type PayItemInput, paySetSchema, type PaySetInput } from "@/lib/pay-schema";

type Props = { sets: PaySet[]; items: PayItem[]; groups?: CostGroup[]; amounts?: CostGroupAmounts[]; today: string };
type Start = { set: PaySet | null; version: Pick<PayVersion, "settings" | "lines">; name: string; from: string };
type DialogState =
  | { name: "set"; start: Start }
  | { name: "item"; item: PayItem | null }
  | { name: "group"; group: CostGroup | null; now: CostGroupAmounts | undefined }
  | { name: "delete"; title: string; words: string; done: string; run: () => ReturnType<typeof deletePayItem> }
  | { name: "upload" }
  | null;

export function PayRulesManager({ sets, items, groups = [], amounts = [], today }: Props) {
  const { allCompanies: canEdit } = useAccess();
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [from, setFrom] = useState(nextMonth(today));
  const close = () => setOpen(null);
  return (
    <>
      <p className="max-w-3xl text-muted-foreground">
        A rule set says how hours become pay. Each worker is on one set, with a rate of their own. Every change has a start date, so the months before it keep the old rules.
      </p>
      <SharedListNote />
      <div className="flex flex-wrap gap-2">
        {canEdit && <Button onClick={() => setOpen({ name: "set", start: { set: null, version: { settings: NEW_SETTINGS, lines: NEW_LINES }, name: "", from: `${today.slice(0, 7)}-01` } })}><Plus aria-hidden /> Add a rule set</Button>}
        <ExcelDownload name="pay-rules" count={sets.length} of="rule set" sheets={() => rulesSheets(sets, items, today)} />
        {canEdit && <Button variant="outline" onClick={() => setOpen({ name: "upload" })}><Upload aria-hidden /> Upload Excel</Button>}
        <Link href="/admin/pay/try" className={buttonVariants({ variant: "outline" })}><Calculator aria-hidden /> Try it</Link>
      </div>

      {sets.map((set) => {
        const now = currentOr(set.versions, today);
        if (!now) return null;
        const later = set.versions.filter((v) => v.from_date > today && v.id !== now.id).sort((a, b) => a.from_date.localeCompare(b.from_date));
        const edit = (v: PayVersion, day: string) => setOpen({ name: "set", start: { set, version: v, name: set.name, from: day } });
        return (
          <section key={set.id} aria-label={set.name} className="space-y-4 rounded-xl border bg-card p-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div className="min-w-0">
                <h2 className="flex flex-wrap items-center gap-2 text-lg font-semibold">
                  {set.name} <Badge variant="outline">Paid by the {set.basis}</Badge>{!set.is_active && <Badge variant="secondary">Switched off</Badge>}
                </h2>
                {set.note && <p className="text-muted-foreground">{set.note}</p>}
                <p className="text-muted-foreground">These rules {now.from_date > today ? "start" : "started"} on {formatDate(now.from_date)}{now.saved_by_name && `, saved by ${now.saved_by_name}`}.</p>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" aria-label={`Edit ${set.name}`} onClick={() => edit(now, now.from_date > today ? now.from_date : nextMonth(today))}><Pencil aria-hidden /> Edit</Button>
                  <Button variant="outline" size="sm" aria-label={`Copy ${set.name}`} onClick={() => setOpen({ name: "set", start: { set: null, version: now, name: `${set.name} (copy)`, from: `${today.slice(0, 7)}-01` } })}><Copy aria-hidden /> Copy</Button>
                  <Button variant="outline" size="sm" disabled={pending} aria-label={`Switch ${set.is_active ? "off" : "on"} ${set.name}`} onClick={() => run(() => setPayRulesActive(set.id, !set.is_active), set.is_active ? "Switched off. Workers on it stay on it" : "Switched on")}>
                    Switch {set.is_active ? "off" : "on"}
                  </Button>
                  <Button
                    variant="ghost" size="sm" aria-label={`Delete ${set.name}`}
                    onClick={() => setOpen({ name: "delete", title: `Delete ${set.name}?`, words: "The rule set and all its earlier rules are deleted. This cannot be undone. A set that workers are or were on cannot be deleted, only switched off.", done: "Rule set deleted", run: () => deletePayRules(set.id) })}
                  >
                    <Trash2 aria-hidden />
                  </Button>
                </div>
              )}
            </div>
            <Rules lines={now.lines} />
            <Settings s={now.settings} basis={set.basis} />
            {later.map((v) => (
              <div key={v.id} className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-dashed px-4 py-2.5">
                <p><span className="font-medium">New rules from {formatDate(v.from_date)}</span>{v.saved_by_name && `, saved by ${v.saved_by_name}`}</p>
                {canEdit && (
                  <div className="flex gap-2">
                    <Button variant="outline" size="sm" aria-label={`See or edit ${set.name} from ${formatDate(v.from_date)}`} onClick={() => edit(v, v.from_date)}>See or edit</Button>
                    <Button
                      variant="ghost" size="sm" aria-label={`Delete ${set.name} from ${formatDate(v.from_date)}`}
                      onClick={() => setOpen({ name: "delete", title: `Delete the rules from ${formatDate(v.from_date)}?`, words: "The rules before them then stay in force.", done: "Deleted", run: () => deletePayRules(set.id, v.from_date) })}
                    >
                      <Trash2 aria-hidden />
                    </Button>
                  </div>
                )}
              </div>
            ))}
          </section>
        );
      })}

      <section aria-label="Pay items" className="space-y-4 rounded-xl border bg-card p-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Pay items</h2>
            <p className="max-w-2xl text-muted-foreground">Your own columns, such as Transport, Food or Dormitory. A company cost, such as the levy, is what the company pays on top. Each one gets a column in the workers&apos; Excel file, where you enter the amount for each worker.</p>
          </div>
          {canEdit && <Button variant="outline" onClick={() => setOpen({ name: "item", item: null })}><Plus aria-hidden /> Add a pay item</Button>}
        </div>
        {items.length === 0 ? <p className="text-muted-foreground">No pay items yet.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Pay item</TableHead><TableHead>Type</TableHead><TableHead>The amount is</TableHead><TableHead>Less for unpaid days</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {items.map((i) => (
                <TableRow key={i.id}>
                  <TableCell className="font-medium">{i.name} {!i.is_active && <Badge variant="secondary">Switched off</Badge>}</TableCell>
                  <TableCell>{{ allowance: "Allowance", deduction: "Deduction", cost: "Company cost" }[i.kind]}</TableCell>
                  <TableCell>{i.unit === "rate" ? UNITS.rate : `$ ${UNITS[i.unit]}`}</TableCell>
                  <TableCell>{i.unit === "month" ? (i.reduces ? "Yes" : "No") : "Only days worked count"}</TableCell>
                  <TableCell className="text-right">
                    {canEdit && (
                      <>
                        <Button variant="ghost" size="sm" aria-label={`Edit ${i.name}`} onClick={() => setOpen({ name: "item", item: i })}><Pencil aria-hidden /></Button>
                        <Button
                          variant="ghost" size="sm" aria-label={`Delete ${i.name}`}
                          onClick={() => setOpen({ name: "delete", title: `Delete ${i.name}?`, words: "A pay item that workers have or had cannot be deleted, only switched off.", done: "Pay item deleted", run: () => deletePayItem(i.id) })}
                        >
                          <Trash2 aria-hidden />
                        </Button>
                      </>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </section>

      <section aria-label="Cost groups" className="space-y-4 rounded-xl border bg-card p-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Cost groups</h2>
            <p className="max-w-2xl text-muted-foreground">What workers of one kind cost the company each month, such as the levy and the dormitory of an R1 worker. Put each worker in a group under Workers&apos; pay or in its Excel file. Someone who starts or leaves within a month costs a part of it.</p>
          </div>
          {canEdit && <Button variant="outline" onClick={() => setOpen({ name: "group", group: null, now: undefined })}><Plus aria-hidden /> Add a cost group</Button>}
        </div>
        {groups.length === 0 ? <p className="text-muted-foreground">No cost groups yet. Workers without one cost only their pay.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Cost group</TableHead><TableHead>Each month</TableHead><TableHead className="text-right">Together</TableHead><TableHead /></TableRow></TableHeader>
            <TableBody>
              {groups.map((g) => {
                const of = amounts.filter((a) => a.group_id === g.id);
                const now = currentOr(of, today);
                const later = of.filter((a) => a.from_date > today && a.id !== now?.id);
                return (
                  <TableRow key={g.id}>
                    <TableCell className="font-medium">{g.name}</TableCell>
                    <TableCell className="min-w-56 whitespace-normal">
                      {items.filter((i) => now?.items[i.id]).map((i) => `${i.name} ${money(Number(now!.items[i.id]))}`).join(", ") || "Nothing"}
                      <p className="text-muted-foreground">{now && `From ${formatDate(now.from_date)}`}{later.map((a) => `, other amounts from ${formatDate(a.from_date)}`)}</p>
                    </TableCell>
                    <TableCell className="text-right tabular-nums">{money(Object.values(now?.items ?? {}).reduce((sum, n) => sum + Number(n), 0))}</TableCell>
                    <TableCell className="text-right">
                      {canEdit && (
                        <>
                          <Button variant="ghost" size="sm" aria-label={`Edit ${g.name}`} onClick={() => setOpen({ name: "group", group: g, now: later[0] ?? now })}><Pencil aria-hidden /></Button>
                          <Button
                            variant="ghost" size="sm" aria-label={`Delete ${g.name}`}
                            onClick={() => setOpen({ name: "delete", title: `Delete ${g.name}?`, words: "A group that workers are or were in cannot be deleted.", done: "Cost group deleted", run: () => deleteCostGroup(g.id) })}
                          >
                            <Trash2 aria-hidden />
                          </Button>
                        </>
                      )}
                    </TableCell>
                  </TableRow>
                );
              })}
            </TableBody>
          </Table>
        )}
      </section>

      {open?.name === "group" && <GroupDialog group={open.group} now={open.now} items={items} today={today} pending={pending} onClose={close} onSave={(input) => run(() => saveCostGroup(input), "Cost group saved", close)} />}
      {open?.name === "set" && (
        <SetDialog start={open.start} today={today} pending={pending} onClose={close} onSave={(set, day, reason) => run(() => savePayRules({ items: [], sets: [set], from: day, reason }), `Saved. The rules count from ${formatDate(day)}`, close)} />
      )}
      {open?.name === "item" && <ItemDialog item={open.item} pending={pending} onClose={close} onSave={(item) => run(() => savePayRules({ items: [item], sets: [], from: FIRST_PAY_DAY, reason: "" }), "Pay item saved", close)} />}
      {open?.name === "delete" && <FormDialog title={open.title} description={open.words} submitLabel="Delete" destructive pending={pending} pendingLabel="Deleting…" onClose={close} onSubmit={() => run(open.run, open.done, close)} />}
      {open?.name === "upload" && (
        <ExcelUpload
          title="Upload pay rules" pending={pending} onClose={close} from={{ value: from, onChange: setFrom, min: FIRST_PAY_DAY }}
          description="Download the Excel file here, change it, and upload it again. You see every change before it is saved. Rule sets that are not in the file stay as they are."
          read={(sheets) => {
            const parsed = parseRules(sheets, sets, from || today);
            return { ...parsed, changes: rulesChanges(parsed, sets, items, from || today), warnings: parsed.sets.flatMap((s) => lowPay(s).map((w) => `${s.name}. ${w}`)) };
          }}
          onSave={(read, reason) => run(() => savePayRules({ items: read.items, sets: read.sets, from, reason }), "The pay rules are saved", close)}
        />
      )}
    </>
  );
}

const Rules = ({ lines }: { lines: PayLine[] }) => (
  <Table>
    <TableHeader><TableRow><TableHead>Rule</TableHead><TableHead>When</TableHead><TableHead>Hours</TableHead><TableHead>Pays</TableHead><TableHead>Never less than</TableHead><TableHead>Worker can have their own</TableHead></TableRow></TableHeader>
    <TableBody>
      {lines.map((l) => (
        <TableRow key={l.name}>
          <TableCell className="font-medium">{l.name}</TableCell>
          <TableCell>{l.when}</TableCell>
          <TableCell>{bandWords(l)}</TableCell>
          <TableCell>{lineWords(l)}</TableCell>
          <TableCell>{l.floor ? `${l.floor} ${l.floor === 1 ? "day" : "days"} of pay` : ""}</TableCell>
          <TableCell>{l.own ? `${l.own} rate` : ""}</TableCell>
        </TableRow>
      ))}
    </TableBody>
  </Table>
);

function Settings({ s, basis }: { s: PaySettings; basis: "hour" | "month" }) {
  const rows: [string, string][] = [
    ["Normal hours", `${s.day_hours} a day${s.saturday_hours ? `, ${s.saturday_hours} on Saturday` : ""}, ${s.week_hours} a week, ${s.days_per_week} days a week`],
    ["Rest day", `${s.rest_day}, unless the worker has another one`],
    ...(basis === "hour" ? [["Minimum hours", s.min_hours ? `${s.min_hours} a month` : "None"] as [string, string]] : [["Unpaid days", UNPAID[s.unpaid]] as [string, string]]),
    ["Over the hours of the week", s.over_week ? "Paid as overtime" : "No extra"],
    ["Holidays and leave", `Public holidays ${s.pay_holidays ? "paid" : "not paid"}, leave ${s.pay_leave ? "paid" : "not paid"}`],
    ["Annual leave", `${s.annual_first} days in the first year, ${s.annual_step} more each year, up to ${s.annual_max}`],
    ["MC and hospital leave", `${s.sick_days} days of MC; ${s.hospital_days} days with hospital leave`],
  ];
  return <dl className="grid gap-x-8 gap-y-2 sm:grid-cols-2">{rows.map(([name, text]) => <div key={name}><dt className="text-muted-foreground">{name}</dt><dd>{text}</dd></div>)}</dl>;
}

// ----------------------------------------------------------------------- dialogs

type LineDraft = { key: number; name: string; when: PayLine["when"]; from: string; to: string; pays: PayLine["pays"]; value: string; floor: string; own: PayLine["own"] | "" };
const shown = (n: number | null) => (n === null ? "" : String(n));
const number = (s: string) => (s.trim() === "" ? null : Number(s));
const draftOf = (l: PayLine, key: number): LineDraft => ({ key, name: l.name, when: l.when, from: shown(l.from), to: shown(l.to), pays: l.pays, value: shown(l.value), floor: shown(l.floor), own: l.own ?? "" });
const same = (list: readonly string[]) => Object.fromEntries(list.map((x) => [x, x]));
const upper = (words: Record<string, string>) => Object.fromEntries(Object.entries(words).map(([k, v]) => [k, v[0].toUpperCase() + v.slice(1)]));
/** Numbers are kept as they are typed until saving. */
type SettingsDraft = { [K in keyof Required<PaySettings>]: PaySettings[K] extends boolean ? boolean : string };

function SetDialog({ start, today, pending, onSave, onClose }: { start: Start; today: string; pending: boolean; onSave: (set: PaySetInput, from: string, reason: string) => void; onClose: () => void }) {
  const [name, setName] = useState(start.name);
  const [note, setNote] = useState(start.set?.note ?? "");
  const [basis, setBasis] = useState<"hour" | "month">(start.set?.basis ?? (start.version.lines.some((l) => l.when === "Normal day" && l.from === 0) ? "hour" : "month"));
  const [from, setFrom] = useState(start.from);
  const [reason, setReason] = useState("");
  const [lines, setLines] = useState(start.version.lines.map(draftOf));
  const [s, setS] = useState(() => Object.fromEntries(Object.entries({ saturday_hours: null, ...start.version.settings }).map(([k, v]) => [k, typeof v === "boolean" ? v : shown(v as number | null)])) as SettingsDraft);
  const [tried, setTried] = useState(false);

  const parsed = paySetSchema.safeParse({
    ...(start.set && { id: start.set.id }), name, note, basis,
    settings: { ...s, ...Object.fromEntries((["day_hours", "saturday_hours", "week_hours", "days_per_week", "min_hours", "annual_first", "annual_step", "annual_max", "sick_days", "hospital_days"] as const).map((k) => [k, number(s[k])])) },
    lines: lines.map((l) => ({ name: l.name, when: l.when, pays: l.pays, from: number(l.from) ?? 0, to: number(l.to), value: number(l.value), floor: number(l.floor), own: l.own || null })),
  });
  const problem = parsed.success ? null : parsed.error.issues[0];
  const change = (key: number, part: Partial<LineDraft>) => setLines((list) => list.map((l) => (l.key === key ? { ...l, ...part } : l)));
  const setting = (key: keyof PaySettings, label: string, more: React.ComponentProps<"input"> & { hint?: string } = {}) => (
    <Field label={label} inputMode="decimal" value={s[key] as string} onChange={(e) => setS({ ...s, [key]: e.target.value })} {...more} />
  );

  return (
    <FormDialog
      wide="extra" title={start.set ? `Edit ${start.set.name}` : "Add a rule set"} submitLabel="Save" pending={pending} onClose={onClose}
      onSubmit={() => {
        setTried(true);
        if (parsed.success) onSave(parsed.data, from, reason);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-3">
        <Field label="Name" required maxLength={80} value={name} onChange={(e) => setName(e.target.value)} />
        <Choice label="Paid by the" options={{ hour: "Hour", month: "Month" }} value={basis} onChange={(e) => setBasis(e.target.value as "hour" | "month")} />
        <Field label="These rules start on" type="date" required min={FIRST_PAY_DAY} value={from} onChange={(e) => setFrom(e.target.value)} hint={from && from <= today ? "Days since then are paid by the new rules too." : "Days before it keep the old rules."} />
        <div className="sm:col-span-3"><Field label="Note" maxLength={300} value={note} onChange={(e) => setNote(e.target.value)} /></div>
      </div>

      <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">Rules for hours worked</legend>
        <p className="text-sm text-muted-foreground">One rule for each kind of day and part of the day. Leave &ldquo;up to&rdquo; empty for no end. {basis === "month" && "The salary already pays for normal hours."}</p>
        {lines.map((l, i) => (
          <div key={l.key} role="group" aria-label={l.name || `Rule ${i + 1}`} className="space-y-3 rounded-lg border p-3">
            <div className="grid gap-3 sm:grid-cols-4">
              <Field label="Rule" required maxLength={80} value={l.name} onChange={(e) => change(l.key, { name: e.target.value })} />
              <Choice label="When" options={same(WHENS)} value={l.when} onChange={(e) => change(l.key, { when: e.target.value as PayLine["when"] })} />
              <Field label="After hours" inputMode="decimal" value={l.from} onChange={(e) => change(l.key, { from: e.target.value })} />
              <Field label="Up to hours" inputMode="decimal" value={l.to} onChange={(e) => change(l.key, { to: e.target.value })} />
              <Field label="Amount" required inputMode="decimal" value={l.value} onChange={(e) => change(l.key, { value: e.target.value })} />
              <Choice label="Pays" options={upper(PAYS)} value={l.pays} onChange={(e) => change(l.key, { pays: e.target.value as PayLine["pays"], ...(e.target.value === "day" && { own: "" }) })} />
              <Field label="Least, in days of pay" inputMode="decimal" value={l.floor} onChange={(e) => change(l.key, { floor: e.target.value })} />
              <Choice label="Worker's own rate" disabled={l.pays === "day"} options={{ "": "None", ...same(OWN_RATES) }} value={l.own ?? ""} onChange={(e) => change(l.key, { own: e.target.value as LineDraft["own"] })} />
            </div>
            <Button type="button" variant="ghost" size="sm" aria-label={`Take out ${l.name || `rule ${i + 1}`}`} onClick={() => setLines(lines.filter((x) => x.key !== l.key))}><Trash2 aria-hidden /> Take out</Button>
          </div>
        ))}
        <Button type="button" variant="outline" size="sm" onClick={() => setLines([...lines, { key: Math.max(0, ...lines.map((l) => l.key)) + 1, name: "", when: "Normal day", from: "", to: "", pays: "times", value: "", floor: "", own: "" }])}><Plus aria-hidden /> Add a rule</Button>
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">Hours and days</legend>
        <div className="grid gap-3 sm:grid-cols-4">
          {setting("day_hours", "Hours a day")}
          {setting("saturday_hours", "Normal hours on Saturday", { hint: "Overtime after them. Empty: as on other days." })}
          {setting("week_hours", "Hours a week")}
          {setting("days_per_week", "Days a week")}
          <Choice label="Rest day" options={same(WEEKDAYS)} value={s.rest_day} onChange={(e) => setS({ ...s, rest_day: e.target.value as Weekday })} />
        </div>
        {basis === "hour"
          ? setting("min_hours", "Minimum hours a month", { hint: "Empty: none. Paid leave and holidays count as worked hours, and unpaid days make it smaller." })
          : <Choice label="Unpaid days are taken off by" options={UNPAID} value={s.unpaid} onChange={(e) => setS({ ...s, unpaid: e.target.value })} />}
        <Tick label="Pay normal hours over the hours of the week as overtime" checked={s.over_week} onChange={(e) => setS({ ...s, over_week: e.target.checked })} hint="Without it, six days of 8 hours are 48 hours at the normal rate. Ask HR which one your contracts follow." />
      </fieldset>

      <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">Leave and public holidays</legend>
        <div className="grid gap-3 sm:grid-cols-5">
          {setting("annual_first", "Annual leave, first year")}
          {setting("annual_step", "More each year")}
          {setting("annual_max", "Annual leave, most")}
          {setting("sick_days", "Days of MC")}
          {setting("hospital_days", "Hospital leave days")}
        </div>
        <Tick label="Public holidays are paid when not worked" checked={s.pay_holidays} onChange={(e) => setS({ ...s, pay_holidays: e.target.checked })} />
        <Tick label="Approved leave is paid" checked={s.pay_leave} onChange={(e) => setS({ ...s, pay_leave: e.target.checked })} />
      </fieldset>

      {parsed.success && <LowPay warnings={lowPay(parsed.data)} reason={reason} onReason={setReason} />}
      {tried && problem && (
        <p role="alert" className="rounded-lg border border-destructive p-3 text-sm">
          {problem.path[0] === "lines" && typeof problem.path[1] === "number" && `${lines[problem.path[1]]?.name || `Rule ${problem.path[1] + 1}`}: `}{problem.message}
        </p>
      )}
    </FormDialog>
  );
}

function GroupDialog({ group, now, items, today, pending, onSave, onClose }: { group: CostGroup | null; now: CostGroupAmounts | undefined; items: PayItem[]; today: string; pending: boolean; onSave: (input: CostGroupInput) => void; onClose: () => void }) {
  const costs = items.filter((i) => i.kind === "cost" && (i.is_active || now?.items[i.id]));
  return (
    <FormDialog
      title={group ? `Edit ${group.name}` : "Add a cost group"} submitLabel="Save" pending={pending} onClose={onClose} description="Dollars for one worker. To add another kind of cost, add a pay item of the type Company cost first."
      onSubmit={(v) => onSave({ id: group?.id ?? null, name: v.name, from: v.from, items: Object.fromEntries(costs.flatMap((i) => { const n = number(v[i.id].replaceAll(",", "")); return n === null ? [] : [[i.id, n]]; })) })}
    >
      <Field label="Name" name="name" required maxLength={80} defaultValue={group?.name} hint={group ? undefined : "Such as R1, dormitory"} />
      <Field label="These amounts start on" name="from" type="date" required min={FIRST_PAY_DAY} defaultValue={!group ? FIRST_PAY_DAY : now && now.from_date > today ? now.from_date : nextMonth(today)} hint={group ? "Days before it keep the old amounts." : undefined} />
      <div className="grid grid-cols-2 gap-3">
        {costs.map((i) => <Field key={i.id} label={`${i.name} ($)`} name={i.id} inputMode="decimal" defaultValue={now?.items[i.id] ? String(Number(now.items[i.id])) : ""} hint={UNITS[i.unit]} />)}
      </div>
    </FormDialog>
  );
}

function ItemDialog({ item, pending, onSave, onClose }: { item: PayItem | null; pending: boolean; onSave: (item: PayItemInput) => void; onClose: () => void }) {
  const [unit, setUnit] = useState<PayItem["unit"]>(item?.unit ?? "month");
  return (
    <FormDialog
      title={item ? `Edit ${item.name}` : "Add a pay item"} submitLabel="Save" pending={pending} onClose={onClose}
      description="You enter the amount for each worker under Workers' pay, or in the Excel file."
      onSubmit={(v, form) => onSave({ ...(item && { id: item.id }), name: v.name, kind: v.kind as PayItem["kind"], unit, reduces: form.has("reduces"), is_active: item ? form.has("is_active") : true })}
    >
      <Field label="Name" name="name" required maxLength={60} defaultValue={item?.name} />
      <Choice label="Type" name="kind" defaultValue={item?.kind ?? "allowance"} options={{ allowance: "Allowance, added to the pay", deduction: "Deduction, taken off the pay", cost: "Company cost, never on the payslip" }} />
      <Choice label="The amount is" value={unit} onChange={(e) => setUnit(e.target.value as PayItem["unit"])} options={{ month: "Dollars a month", day: "Dollars a day worked", hour: "Dollars an hour worked", rate: "Hours of the worker's rate, each day worked" }} />
      {unit === "month" && <Tick label="Less for unpaid days" name="reduces" defaultChecked={item?.reduces ?? false} hint="With 2 unpaid days of 26, 24/26 of the amount counts." />}
      {item && <Tick label="In use" name="is_active" defaultChecked={item.is_active} hint="When it is off, workers who have it keep it, and nobody new gets it." />}
    </FormDialog>
  );
}
