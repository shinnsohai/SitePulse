"use client";

import { useState } from "react";
import { keepMonth, moveMonth, undoMonth } from "@/app/admin/month-actions";
import { useAccess } from "@/components/admin/access";
import { GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import type { MonthState } from "@/lib/database.types";
import { formatDate, monthName, sgDate } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import { DRAFT, PATHS, shortBy, statusOf, stepWords } from "@/lib/month-states";
import { money } from "@/lib/pay";

export const StatusBadge = ({ state }: { state: Pick<MonthState, "status"> | undefined }) => {
  const status = statusOf(state);
  return <Badge variant={status === DRAFT ? "outline" : "secondary"} className={status === "Paid" ? GOOD : undefined}>{status}</Badge>;
};

type Props = {
  kind: MonthState["kind"];
  /** The claim sheet or the subcontractor. Null for the pay. */
  refId: string | null;
  /** "BB-01". In the middle of a sentence. */
  name: string;
  month: string;
  /** The last day with figures. */
  until: string;
  state: MonthState | undefined;
  /** By the timecards, prices and pay of now. */
  now: number;
  /** What was kept. */
  kept: number | null;
  /** What is left out of the amount, to see before it is kept. */
  missing: string[];
};

/** Where a month is between draft and paid, and the button for the next step. */
export function MonthStatus({ kind, refId, name, month, until, state, now, kept, missing }: Props) {
  const { pending, run } = useAction();
  const { allCompanies, superAdmin } = useAccess();
  const [open, setOpen] = useState<"next" | "certify" | "undo" | null>(null);
  const path: readonly string[] = PATHS[kind];
  const status = statusOf(state);
  const next = path[path.indexOf(status) + 1];
  const over = until === monthDays(month).at(-1);
  const close = () => setOpen(null);
  const mayStep = allCompanies && next && (next !== "Approved" || superAdmin);
  const verb = { Submitted: "Mark as submitted", Approved: "Approve", Certified: "Enter the certified amount", Paid: "Mark as paid" }[next] ?? "";
  const differs = kept === null ? 0 : Math.round((now - kept) * 100) / 100;
  const short = state ? shortBy(state) : 0;
  const note = (hint?: string) => <Field label="Note" name="note" maxLength={300} hint={hint} />;
  return (
    <section aria-label={`Status of ${name}`} className="space-y-3 rounded-xl border bg-card p-5 text-sm">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <ol className="flex flex-wrap items-center gap-x-2 gap-y-1">
          {path.map((p, i) => (
            <li key={p} aria-current={p === status ? "step" : undefined} className="flex items-center gap-2">
              {i > 0 && <span aria-hidden className="h-px w-4 bg-border" />}
              {p === status ? <StatusBadge state={state} /> : <span className="text-muted-foreground">{p}</span>}
            </li>
          ))}
        </ol>
        <div className="flex flex-wrap gap-2">
          {state && superAdmin && <Button variant="outline" onClick={() => setOpen("undo")}>{path.indexOf(status) === 1 ? "Open again" : `Undo ${status}`}</Button>}
          {status === "Certified" && allCompanies && <Button variant="outline" onClick={() => setOpen("certify")}>Correct the amount</Button>}
          {mayStep && <Button disabled={!over || (!state && now <= 0)} onClick={() => setOpen(next === "Certified" ? "certify" : "next")}>{verb}</Button>}
        </div>
      </div>
      {!state && (
        <p className="text-muted-foreground">
          {!over ? `You can ${kind === "claim" ? "submit" : "approve"} it once ${monthName(month)} is over.` : kind === "claim" ? "Send the Excel file to the client, and mark it as submitted here. Its figures then stay as they are." : superAdmin ? "Once it is approved, its figures stay as they are." : "A Super Admin approves it. Its figures then stay as they are."}
        </p>
      )}
      {state && (
        <ul className="space-y-1 text-muted-foreground">{state.steps.map((s, i) => <li key={i}>{stepWords(s)}</li>)}</ul>
      )}
      {Math.abs(short) > 0.004 && <p className="font-medium">The client certified {money(Math.abs(short))} {short > 0 ? "less" : "more"} than was claimed. Money counts the certified amount.</p>}
      {state && Math.abs(differs) > 0.004 && (
        <p className="rounded-lg border border-caution px-4 py-3">
          <span className="font-semibold">Something changed since then.</span> By the timecards, prices and pay of now it would be {money(now)}, {money(Math.abs(differs))} {differs > 0 ? "more" : "less"}. {path.indexOf(status) === 1 ? "To use that, a Super Admin opens it again." : "To use that, a Super Admin takes back each step."}
        </p>
      )}

      {open === "next" && !state && (
        <FormDialog
          title={kind === "claim" ? `Mark ${name} as submitted?` : `Approve ${name}?`} submitLabel={verb} pending={pending} onClose={close}
          description={`${money(now)}${kind === "pay" ? " before deductions" : " before GST"}, for ${monthName(month)}. The figures stay as they are from now on, also when a timecard or a price changes. Only a Super Admin can open it again.`}
          onSubmit={(v) => run(() => keepMonth({ kind, ref: refId, month, seen: now, note: v.note }), kind === "claim" ? "Marked as submitted" : "Approved", close)}
        >
          {missing.length > 0 && (
            <div role="alert" className="rounded-lg border border-caution p-3 text-sm">
              <p className="font-semibold">This is not in the amount, and stays out</p>
              <ul className="list-disc pl-5">{missing.map((m) => <li key={m}>{m}</li>)}</ul>
            </div>
          )}
          {note(kind === "claim" ? "Such as the number of your invoice" : undefined)}
        </FormDialog>
      )}
      {open === "next" && state && (
        <FormDialog title={`Mark ${name} as paid?`} description={`For ${monthName(month)}.`} submitLabel="Mark as paid" pending={pending} onClose={close} onSubmit={(v) => run(() => moveMonth({ id: state.id, status: "Paid", day: v.day, note: v.note }), "Marked as paid", close)}>
          <Field label="Paid on" name="day" type="date" required min={`${month}-01`} max={sgDate(new Date())} defaultValue={sgDate(new Date())} />
          {note()}
        </FormDialog>
      )}
      {open === "certify" && state && (
        <FormDialog
          title="What the client certified" description={`${name}, ${monthName(month)}. Claimed: ${money(Number(state.amount))} before GST.`} submitLabel="Save" pending={pending} onClose={close}
          onSubmit={(v) => run(() => moveMonth({ id: state.id, status: "Certified", amount: v.amount.trim() === "" ? NaN : Number(v.amount.replaceAll(",", "")), note: v.note }), "Saved", close)}
        >
          <Field label="Certified before GST ($)" name="amount" inputMode="decimal" required defaultValue={String(Number(state.certified ?? state.amount))} hint="It takes the place of the claim in Money." />
          {note("Such as why it is less")}
        </FormDialog>
      )}
      {open === "undo" && state && (
        <FormDialog
          title={path.indexOf(status) === 1 ? `Open ${name} again?` : `Undo ${status}?`} submitLabel={path.indexOf(status) === 1 ? "Open again" : "Undo"} destructive pending={pending} onClose={close}
          description={path.indexOf(status) === 1 ? `${monthName(month)} is a draft again. The kept figures go, and it follows the timecards, prices and pay of now.${kind === "pay" ? " Workers can no longer see their payslips of this month." : ""}` : `${monthName(month)} goes back to ${path[path.indexOf(status) - 1]}. Its figures stay as they are.${state.paid_on ? ` It was paid on ${formatDate(state.paid_on)}.` : ""}`}
          onSubmit={(v) => run(() => undoMonth({ id: state.id, status: state.status, reason: v.reason }), "Done", close)}
        >
          <Field label="Reason" name="reason" maxLength={300} required hint="It goes to the Logs, with your name." />
        </FormDialog>
      )}
    </section>
  );
}
