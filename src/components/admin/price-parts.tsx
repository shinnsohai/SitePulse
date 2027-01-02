"use client";

import { Copy, Pencil, Trash2 } from "lucide-react";
import { useState } from "react";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { Choice, nextMonth, Tick } from "@/components/admin/pay-parts";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BASES, lineName, OTHER_ROLES } from "@/lib/claim-sheets";
import { claimLineSchema, type ClaimLineInput } from "@/lib/claims-schema";
import type { ClaimLine } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { money } from "@/lib/pay";

// The prices of a claim sheet, and those of a subcontractor: the same table, and the same form.

const short = (n: number) => String(Math.round(Number(n) * 100) / 100);

/** "$160.00 a man-day of 8 hours" */
export function priceWords(l: ClaimLine): string {
  const price = money(Number(l.price));
  if (l.basis === "hour") return `${price} an hour`;
  if (l.basis === "day") return `${price} a man-day of ${short(l.day_hours)} hours`;
  if (l.basis === "fixed") return `${price} every month`;
  return `${price} a month, ${l.month_days === null ? "over its working days" : `1/${short(l.month_days)} for each day`} of ${short(l.day_hours)} hours`;
}
function specialWords(l: ClaimLine): string[] {
  const [sunday, holiday] = [l.sunday_times, l.holiday_times].map((n) => (n === null ? null : short(n)));
  return [
    ...(sunday && sunday === holiday ? [`Sunday and public holiday x ${sunday}`] : [sunday && `Sunday x ${sunday}`, holiday && `Public holiday x ${holiday}`]),
    l.night_times !== null && `${l.night_from} to ${l.night_to} x ${short(l.night_times)}`,
  ].filter((w): w is string => Boolean(w));
}

export const DELETED_PRICE = "Days that used it then follow an earlier price, or have none. This also changes reports of the past.";
/** Whether a price is over, or has a later one in its place. */
export const endedOn = (lines: ClaimLine[], today: string) => (l: ClaimLine) =>
  (l.to_date !== null && l.to_date < today) ||
  lines.some((x) => x.sheet_id === l.sheet_id && x.from_date > l.from_date && x.from_date <= today && (x.basis === "fixed") === (l.basis === "fixed") && (l.basis === "fixed" ? x.name === l.name : x.role_id === l.role_id));

type TableProps = {
  lines: ClaimLine[];
  /** What the prices can be for. */
  names: { id: string; name: string }[];
  sheet: string;
  today: string;
  ended: (line: ClaimLine) => boolean;
  canEdit: boolean;
  withOrder?: boolean;
  onChange: (line: ClaimLine, copy?: boolean) => void;
  onDelete: (line: ClaimLine, label: string) => void;
};
export function PriceTable({ lines, names, sheet, today, ended, canEdit, withOrder, onChange, onDelete }: TableProps) {
  if (lines.length === 0) return <p className="text-muted-foreground">No prices yet.</p>;
  return (
    <Table>
      <TableHeader><TableRow><TableHead>Role</TableHead><TableHead>Price</TableHead>{withOrder && <TableHead className="hidden sm:table-cell">Ordered</TableHead>}<TableHead><span className="sr-only">Change</span></TableHead></TableRow></TableHeader>
      <TableBody>
        {lines.map((l) => {
          const role = l.basis === "fixed" ? "Fixed charge" : (names.find((r) => r.id === l.role_id)?.name ?? OTHER_ROLES);
          const name = lineName(l, names);
          const label = `${name} on ${sheet} from ${formatDate(l.from_date)}`;
          return (
            <TableRow key={l.id}>
              <TableCell className="whitespace-normal">
                <p className="font-medium">{name}</p>
                <p className="text-muted-foreground">{[name !== role && role, l.code && `Item ${l.code}`].filter(Boolean).join(", ")}</p>
                <p className="text-muted-foreground">From {formatDate(l.from_date)}{l.to_date && ` to ${formatDate(l.to_date)}`} {ended(l) ? <Badge variant="secondary">Ended</Badge> : l.from_date > today && <Badge variant="outline">Later</Badge>}</p>
              </TableCell>
              <TableCell className="whitespace-normal">
                <p>{priceWords(l)}</p>
                {l.basis !== "fixed" && <p className="text-muted-foreground">Overtime {l.ot_price === null ? "as a normal hour" : `${money(Number(l.ot_price))} an hour`}{l.ot_code && `, item ${l.ot_code}`}</p>}
                {specialWords(l).map((w) => <p key={w} className="text-muted-foreground">{w}</p>)}
              </TableCell>
              {withOrder && <TableCell className="hidden whitespace-normal tabular-nums sm:table-cell">{l.ordered !== null && Number(l.ordered).toLocaleString("en-SG")}{l.ot_ordered !== null && <p className="text-muted-foreground">{Number(l.ot_ordered).toLocaleString("en-SG")} hours overtime</p>}</TableCell>}
              <TableCell className="text-right whitespace-nowrap">
                {canEdit && (
                  <div className="flex flex-col items-end sm:flex-row sm:justify-end">
                    <Button variant="ghost" size="sm" aria-label={`Change ${label}`} onClick={() => onChange(l)}><Pencil aria-hidden /></Button>
                    <Button variant="ghost" size="sm" aria-label={`Copy ${label} to another role`} onClick={() => onChange(l, true)}><Copy aria-hidden /></Button>
                    <Button variant="ghost" size="sm" aria-label={`Delete ${label}`} onClick={() => onDelete(l, label)}><Trash2 aria-hidden /></Button>
                  </div>
                )}
              </TableCell>
            </TableRow>
          );
        })}
      </TableBody>
    </Table>
  );
}

const number = (s: string | undefined) => (s === undefined || s.trim() === "" ? null : Number(s.replaceAll(",", "")));
const typed = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(Number(n)));
type DialogProps = {
  /** The name of the claim sheet or the subcontractor. */
  sheet: string;
  line: ClaimLine | null;
  /** A new line that starts like this one. */
  copy?: boolean;
  /** What the price can be for, by ID. */
  label: string;
  options: Record<string, string>;
  /** A claim also has item codes and quantities. */
  withOrder?: boolean;
  today: string;
  pending: boolean;
  onSave: (line: ClaimLineInput) => void;
  onClose: () => void;
};
export function PriceDialog({ sheet, line, copy, label, options, withOrder, today, pending, onSave, onClose }: DialogProps) {
  const [basis, setBasis] = useState<ClaimLine["basis"]>(line?.basis ?? "day");
  const [from, setFrom] = useState(line?.from_date ?? `${today.slice(0, 7)}-01`);
  const [keep, setKeep] = useState(true);
  const [price, setPrice] = useState(typed(line?.price));
  const [hours, setHours] = useState(typed(line?.day_hours ?? 8));
  const [monthDays, setMonthDays] = useState(line ? typed(line.month_days) : "26");
  const [problem, setProblem] = useState<string | null>(null);
  const editing = line !== null && !copy;
  const later = editing && from > line.from_date;
  const works = basis !== "fixed";
  const perDay = basis === "month" && Number(monthDays) > 0 ? Number(price) / Number(monthDays) : Number(price);
  const perHour = basis === "hour" ? Number(price) : perDay / Number(hours);
  const known = Number(price) > 0 && Number.isFinite(perHour);
  return (
    <FormDialog
      wide title={`${editing ? "Change a price" : "Add a price"} on ${sheet}`} submitLabel="Save" pending={pending} onClose={onClose}
      onSubmit={(v) => {
        const parsed = claimLineSchema.safeParse({
          ...(editing && !(later && keep) && { id: line.id }), sheet, role_id: v.role || null, name: v.name || null, basis, price: number(v.price), day_hours: works ? number(v.day_hours) : 8, month_days: number(v.month_days),
          ot_price: number(v.ot_price), sunday_times: number(v.sunday_times), holiday_times: number(v.holiday_times), night_times: number(v.night_times), night_from: v.night_from || null, night_to: v.night_to || null,
          code: v.code || null, ot_code: v.ot_code || null, ordered: number(v.ordered), ot_ordered: number(v.ot_ordered), used_before: number(v.used_before) ?? 0, ot_used_before: number(v.ot_used_before) ?? 0, from_date: from, to_date: v.to_date || null,
        });
        setProblem(parsed.success ? null : parsed.error.issues[0].message);
        if (parsed.success) onSave(parsed.data);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice label="The price is for a" value={basis} onChange={(e) => setBasis(e.target.value as typeof basis)} options={BASES} />
        {works && (
          <Choice
            label={label} name="role" defaultValue={copy ? "" : (line?.role_id ?? "")} options={options}
            hint="A role that is missing here can be added on the Trades page."
          />
        )}
        <Field label={!works ? "What the charge is for" : withOrder ? "Description on the claim" : "Description"} name="name" required={!works} maxLength={200} defaultValue={copy ? "" : (line?.name ?? "")} placeholder={works ? "Can stay empty" : "Toiletries and sanitary bins"} />
        {withOrder && <Field label="Item code" name="code" maxLength={60} defaultValue={copy ? "" : (line?.code ?? "")} />}
      </div>
      <div className="grid grid-cols-2 items-start gap-4 sm:grid-cols-4">
        <Field label="Price ($)" name="price" required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        {works && <Field label="Hours in a day" name="day_hours" required inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />}
        {basis === "month" && <Field label="Days in a month" name="month_days" inputMode="decimal" value={monthDays} onChange={(e) => setMonthDays(e.target.value)} hint="Empty: its working days" />}
        {works && <Field label="Overtime ($ an hour)" name="ot_price" inputMode="decimal" defaultValue={typed(line?.ot_price)} hint="Empty: a normal hour" />}
      </div>
      {works && known && (
        <p role="status" className="text-sm text-muted-foreground">
          {basis === "month" && !(Number(monthDays) > 0) ? "Someone who works every Monday to Saturday that is no public holiday counts at the full price." : `${basis === "month" ? `${money(perDay)} for each day worked, ` : ""}${money(perHour)} for a normal hour. Hours after ${hours} in a day are overtime.`}
        </p>
      )}
      {works && (
        <fieldset className="space-y-3">
          <legend className="mb-1 font-semibold">Times the normal price</legend>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
            <Field label="Sunday" name="sunday_times" inputMode="decimal" placeholder="1.5" defaultValue={typed(line?.sunday_times)} />
            <Field label="Public holiday" name="holiday_times" inputMode="decimal" placeholder="1.5" defaultValue={typed(line?.holiday_times)} />
            <Field label="Night" name="night_times" inputMode="decimal" placeholder="1.5" defaultValue={typed(line?.night_times)} />
            <Field label="Night from" name="night_from" type="time" defaultValue={line?.night_from ?? ""} />
            <Field label="Night to" name="night_to" type="time" defaultValue={line?.night_to ?? ""} />
          </div>
          <p className="text-sm text-muted-foreground">Leave empty for no difference. They do not add up: the highest counts.</p>
        </fieldset>
      )}
      {withOrder && (
        <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">The order</legend>
        <div className="grid grid-cols-2 items-start gap-3 sm:grid-cols-3">
          <Field label={{ day: "Man-days ordered", hour: "Hours ordered", month: "Man-months ordered", fixed: "Months ordered" }[basis]} name="ordered" inputMode="decimal" defaultValue={copy ? "" : typed(line?.ordered)} hint={basis === "month" ? "People x months" : undefined} />
          <Field label="Used before Site Pulse" name="used_before" inputMode="decimal" defaultValue={copy ? "" : typed(line?.used_before || null)} />
          {works && <span className="hidden sm:block" />}
          {works && (
            <>
              <Field label="Overtime hours ordered" name="ot_ordered" inputMode="decimal" defaultValue={copy ? "" : typed(line?.ot_ordered)} />
              <Field label="Overtime used before" name="ot_used_before" inputMode="decimal" defaultValue={copy ? "" : typed(line?.ot_used_before || null)} />
              <Field label="Overtime item code" name="ot_code" maxLength={60} defaultValue={copy ? "" : (line?.ot_code ?? "")} />
            </>
          )}
        </div>
        </fieldset>
      )}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="First day" type="date" required value={from} onChange={(e) => setFrom(e.target.value)} hint={editing ? `For a new price, choose the day it starts, such as ${formatDate(nextMonth(today))}.` : undefined} />
        <Field label="Last day" name="to_date" type="date" min={from} defaultValue={line?.to_date ?? ""} hint="Can stay empty" />
      </div>
      {later && <Tick label={`Keep the old price for the days before ${formatDate(from)}`} checked={keep} onChange={(e) => setKeep(e.target.checked)} />}
      {editing && !later && <p className="text-sm text-muted-foreground">This corrects the price for every day since {formatDate(from)}.</p>}
      {problem && <p role="alert" className="rounded-lg border border-destructive p-3 text-sm">{problem}</p>}
    </FormDialog>
  );
}
