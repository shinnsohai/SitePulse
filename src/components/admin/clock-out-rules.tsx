"use client";

import { Pencil, Timer } from "lucide-react";
import { useState } from "react";
import { saveClockOutRule } from "@/app/admin/timecard-actions";
import { CompanyFilter, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect, named, SHORT } from "@/components/admin/multi-select";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { NO_TRADE } from "@/lib/attendance-report";
import { minutesWords, ruleOn, ruleWords } from "@/lib/clock-out-rules";
import { ofCompanies } from "@/lib/companies";
import type { ClockOutRule } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { FIRST_MONTH } from "@/lib/timecard";

type Props = {
  rules: ClockOutRule[];
  /** Active workers, by name. */
  workers: { id: string; worker_code: string; full_name: string; trade: string | null; packages: string[]; named_employer: string | null; payout_company: string | null }[];
  packages: { code: string; name: string }[];
  today: string;
};
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;
const BOX = "size-4 shrink-0 accent-primary";

/** How early a worker may clock out and still get the full time: for everyone, and for the ticked workers. */
export function ClockOutRules({ rules, workers, packages, today }: Props) {
  const { pending, run } = useAction();
  const { allCompanies } = useAccess();
  const [find, setFind] = useState("");
  const [companies, setCompanies] = useState<string[]>([]);
  const [trades, setTrades] = useState<string[]>([]);
  const [codes, setCodes] = useState<string[]>([]);
  const [kind, setKind] = useState<"all" | "own" | "everyone">("all");
  const [chosen, setChosen] = useState<ReadonlySet<string>>(new Set());
  const [open, setOpen] = useState<"everyone" | "workers" | null>(null);
  const [own, setOwn] = useState(true);

  const everyone = ruleOn(rules, null, today);
  const inForce = everyone.now?.minutes ?? 0;
  const words = find.trim().toLowerCase();
  const rows = workers.map((w) => {
    const { now, later } = ruleOn(rules, w.id, today);
    return { ...w, minutes: now?.minutes ?? null, later };
  });
  const shown = rows.filter(
    (w) =>
      [w.full_name, w.worker_code].some((text) => text.toLowerCase().includes(words)) &&
      ofCompanies(w, companies) &&
      (trades.length === 0 || trades.includes(w.trade ?? NO_TRADE)) &&
      (codes.length === 0 || w.packages.some((code) => codes.includes(code))) &&
      (kind === "all" || (kind === "own") === (w.minutes !== null || w.later.some((r) => r.minutes !== null))),
  );
  // What is hidden is never included.
  const ticked = shown.filter((w) => chosen.has(w.id));
  const tick = (ids: string[], on: boolean) => {
    const next = new Set(chosen);
    for (const id of ids) if (on) next.add(id); else next.delete(id);
    setChosen(next);
  };
  const close = () => setOpen(null);
  const from = <Field label="Count from" name="from" type="date" required min={`${FIRST_MONTH}-01`} defaultValue={today} hint="Days before this keep the rule they had. Rules that were set to start on this day or later are replaced." />;
  const minutes = (value: number) => (
    <Field label="Minutes early, at most" name="minutes" type="number" step={1} min={0} max={29} required defaultValue={value} hint="With 10, clocking out at 21:50 counts as 22:00, and at 21:20 as 21:30. 0 means the real time counts." />
  );
  const SIGNED = "Approved months stay as they are. Days that are already signed and change because of this are asked again.";

  return (
    <section aria-label="Clocking out early" className="rounded-xl border bg-card">
      <div className="space-y-3 p-4">
        <h2 className="font-heading text-lg font-semibold">Clocking out early</h2>
        <p className="max-w-3xl text-muted-foreground">Someone who clocks out a few minutes before a full or half hour can still get the full time. Tick workers to give them a rule of their own.</p>
        <div className="flex flex-wrap items-center gap-3 rounded-lg border px-4 py-3">
          <p className="flex-1">
            <span className="font-medium">Everyone: {minutesWords(inForce).toLowerCase()}</span>
            {everyone.later.map((r) => <span key={r.from_date} className="block text-sm text-muted-foreground">From {formatDate(r.from_date)}: {minutesWords(r.minutes ?? 0).toLowerCase()}</span>)}
            {!allCompanies && <span className="block text-sm text-muted-foreground">Only an admin who looks after all companies can change this one.</span>}
          </p>
          {allCompanies && <Button variant="outline" size="sm" onClick={() => setOpen("everyone")}><Pencil aria-hidden /> Change for everyone</Button>}
        </div>
      </div>
      <div className="flex flex-wrap items-end gap-3 px-4 pb-3">
        <Input type="search" aria-label="Find a worker" placeholder="Find name or ID" className="h-10 min-w-48 flex-1" value={find} onChange={(e) => setFind(e.target.value)} />
        <CompanyFilter orNone className={SHORT} value={companies} onChange={setCompanies} />
        <MultiSelect label="Trade" all="All trades" className={SHORT} options={[...new Set(workers.map((w) => w.trade ?? NO_TRADE))].sort().map(named)} value={trades} onChange={setTrades} />
        <MultiSelect label="Package" all="All packages" className={SHORT} options={packages.map((p) => ({ value: p.code, label: `${p.code} ${p.name}` }))} value={codes} onChange={setCodes} />
        <label className={SHORT}>
          <span className="block">Rule</span>
          <NativeSelect value={kind} onChange={(e) => setKind(e.target.value as typeof kind)}>
            <option value="all">All rules</option>
            <option value="own">Own rule</option>
            <option value="everyone">As everyone</option>
          </NativeSelect>
        </label>
        <Button className="h-10" disabled={ticked.length === 0} onClick={() => { setOwn(true); setOpen("workers"); }}>
          <Timer aria-hidden /> {ticked.length === 0 ? "Set rule" : `Set rule for ${people(ticked.length)}`}
        </Button>
      </div>
      <p className="px-4 pb-3 text-sm text-muted-foreground" aria-live="polite">
        {ticked.length > 0 ? `${people(ticked.length)} ticked of ${shown.length} shown.` : `${people(shown.length)} shown. Tick some to set their rule.`}
      </p>
      <div className="max-h-[32rem] overflow-y-auto border-t">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead className="w-10 pl-4">
                <input
                  type="checkbox" aria-label="Tick everyone shown" className={BOX} disabled={shown.length === 0}
                  checked={shown.length > 0 && ticked.length === shown.length} onChange={(e) => tick(shown.map((w) => w.id), e.target.checked)}
                />
              </TableHead>
              <TableHead>Worker</TableHead><TableHead>Trade</TableHead><TableHead>Packages</TableHead><TableHead>Rule</TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {shown.map((w) => (
              <TableRow key={w.id}>
                <TableCell className="pl-4"><input type="checkbox" aria-label={`Tick ${w.full_name}`} className={BOX} checked={chosen.has(w.id)} onChange={(e) => tick([w.id], e.target.checked)} /></TableCell>
                <TableCell><span className="block font-medium">{w.full_name}</span><span className="text-sm text-muted-foreground">{w.worker_code}</span></TableCell>
                <TableCell>{w.trade ?? <span className="text-muted-foreground">{NO_TRADE}</span>}</TableCell>
                <TableCell>{w.packages.join(", ")}</TableCell>
                <TableCell>
                  {w.minutes === null ? <span className="text-muted-foreground">As everyone</span> : <Badge variant="outline">{minutesWords(w.minutes)}</Badge>}
                  {w.later.map((r) => <span key={r.from_date} className="block text-sm text-muted-foreground">From {formatDate(r.from_date)}: {ruleWords(r.minutes).toLowerCase()}</span>)}
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
        {shown.length === 0 && <p className="py-12 text-center text-muted-foreground">No workers match.</p>}
      </div>

      {open === "everyone" && (
        <FormDialog
          title="Change the rule for everyone" submitLabel="Save" pending={pending} onClose={close} description={`Workers with a rule of their own keep it. ${SIGNED}`}
          onSubmit={(v) => run(() => saveClockOutRule({ workers: null, from: v.from, minutes: v.minutes }), "Rule for everyone saved", close)}
        >
          {minutes(inForce || 10)}
          {from}
        </FormDialog>
      )}
      {open === "workers" && (
        <FormDialog
          title={`Set the rule for ${people(ticked.length)}`} submitLabel="Save" pending={pending} onClose={close} description={SIGNED}
          onSubmit={(v) =>
            run(() => saveClockOutRule({ workers: ticked.map((w) => w.id), from: v.from, minutes: own ? v.minutes : null }), `Rule saved for ${people(ticked.length)}`, () => {
              close();
              setChosen(new Set());
            })
          }
        >
          <fieldset className="space-y-2">
            <legend className="sr-only">Rule</legend>
            {([[true, "A rule of their own"], [false, "The same as everyone"]] as const).map(([value, label]) => (
              <label key={label} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg border px-3 text-sm font-medium">
                <input type="radio" name="kind" className={BOX} checked={own === value} onChange={() => setOwn(value)} /> {label}
              </label>
            ))}
          </fieldset>
          {own && minutes(ticked.find((w) => w.minutes !== null)?.minutes ?? (inForce || 10))}
          {from}
        </FormDialog>
      )}
    </section>
  );
}
