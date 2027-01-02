"use client";

import { Copy, Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { deleteClaimLine, deleteClaimSheet, deleteClient, saveClaims } from "@/app/admin/claim-actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect } from "@/components/admin/multi-select";
import { Choice, ExcelDownload, ExcelUpload, nextMonth, Tick } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { BASES, lineName, OTHER_ROLES } from "@/lib/claim-sheets";
import { claimChanges, type ClaimSetup, parseClaims, setupSheets } from "@/lib/claims-excel";
import { claimLineSchema, type ClaimLineInput, type ClaimsInput } from "@/lib/claims-schema";
import type { ClaimLine, ClaimSheet, Client } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { money } from "@/lib/pay";

type DialogState =
  | { name: "client"; client: Client | null }
  | { name: "sheet"; sheet: ClaimSheet | null }
  | { name: "line"; sheet: ClaimSheet; line: ClaimLine | null; /** A new line that starts like this one. */ copy?: boolean }
  | { name: "delete"; title: string; words: string; run: () => ReturnType<typeof deleteClient> }
  | { name: "upload" }
  | null;
const NEW = "new";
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

export function ClaimSheetsManager({ setup, today }: { setup: ClaimSetup; today: string }) {
  const { clients, packages, sheets, lines, roles } = setup;
  const { allCompanies: canEdit } = useAccess();
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [earlier, setEarlier] = useState(false);
  const close = () => setOpen(null);
  const ended = (l: ClaimLine) =>
    (l.to_date !== null && l.to_date < today) ||
    lines.some((x) => x.sheet_id === l.sheet_id && x.from_date > l.from_date && x.from_date <= today && (x.basis === "fixed") === (l.basis === "fixed") && (l.basis === "fixed" ? x.name === l.name : x.role_id === l.role_id));
  const without = packages.filter((p) => p.is_active && !p.sheet_id);

  return (
    <>
      <p className="max-w-3xl text-muted-foreground">
        One claim sheet for each quotation or order of a client, such as ABC-02, with a price for each role. Choose which packages are claimed on it. The hours come from the timecards.
      </p>
      <SharedListNote />
      <div className="flex flex-wrap items-center gap-2">
        {canEdit && <Button onClick={() => setOpen({ name: "sheet", sheet: null })}><Plus aria-hidden /> Add a claim sheet</Button>}
        <ExcelDownload name="claim-sheets" count={lines.length} of="price" sheets={() => setupSheets(setup)} />
        {canEdit && <Button variant="outline" onClick={() => setOpen({ name: "upload" })}><Upload aria-hidden /> Upload Excel</Button>}
        {lines.some(ended) && <div className="ml-2"><Tick label="Show ended prices" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} /></div>}
      </div>

      {without.length > 0 && (
        <p role="status" className="max-w-3xl rounded-lg border border-caution bg-card px-4 py-3 text-sm">
          <span className="font-semibold">{without.length === 1 ? "1 package is" : `${without.length} packages are`} not on a claim sheet,</span> so nothing is claimed there: {without.map((p) => p.code).join(", ")}.
        </p>
      )}
      {sheets.length === 0 && <p className="rounded-xl border bg-card px-5 py-8 text-center text-muted-foreground">No claim sheets yet. Add the first one here, or fill in the Excel file.</p>}

      {sheets.map((s) => {
        const mine = lines.filter((l) => l.sheet_id === s.id);
        const shown = mine.filter((l) => earlier || !ended(l));
        const places = packages.filter((p) => p.sheet_id === s.id);
        return (
          <section key={s.id} aria-label={s.name} className="space-y-4 rounded-xl border bg-card p-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h2 className="text-lg font-semibold">{s.name}</h2>
                <p className="text-muted-foreground">{clients.find((c) => c.id === s.client_id)?.name}. {places.length === 0 ? "No packages yet, so nothing is claimed." : `${places.length === 1 ? "Package" : "Packages"}: ${places.map((p) => p.code).join(", ")}`}</p>
              </div>
              {canEdit && (
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" aria-label={`Add a price to ${s.name}`} onClick={() => setOpen({ name: "line", sheet: s, line: null })}><Plus aria-hidden /> Add a price</Button>
                  <Button variant="outline" size="sm" aria-label={`Change ${s.name}`} onClick={() => setOpen({ name: "sheet", sheet: s })}><Pencil aria-hidden /> Change</Button>
                  <Button variant="ghost" size="sm" aria-label={`Delete ${s.name}`} onClick={() => setOpen({ name: "delete", title: `Delete ${s.name}?`, words: `Its ${mine.length} ${mine.length === 1 ? "price is" : "prices are"} deleted too, and its packages have no claim sheet any more. This also changes reports of the past.`, run: () => deleteClaimSheet(s.id) })}><Trash2 aria-hidden /></Button>
                </div>
              )}
            </div>
            {shown.length === 0 ? <p className="text-muted-foreground">No prices yet.</p> : (
              <Table>
                <TableHeader><TableRow><TableHead>Role</TableHead><TableHead>Price</TableHead><TableHead className="hidden sm:table-cell">Ordered</TableHead><TableHead><span className="sr-only">Change</span></TableHead></TableRow></TableHeader>
                <TableBody>
                  {shown.map((l) => {
                    const role = l.basis === "fixed" ? "Fixed charge" : (roles.find((r) => r.id === l.role_id)?.name ?? OTHER_ROLES);
                    const name = lineName(l, roles);
                    const label = `${name} on ${s.name} from ${formatDate(l.from_date)}`;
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
                        <TableCell className="hidden whitespace-normal tabular-nums sm:table-cell">{l.ordered !== null && Number(l.ordered).toLocaleString("en-SG")}{l.ot_ordered !== null && <p className="text-muted-foreground">{Number(l.ot_ordered).toLocaleString("en-SG")} hours overtime</p>}</TableCell>
                        <TableCell className="text-right whitespace-nowrap">
                          {canEdit && (
                            <div className="flex flex-col items-end sm:flex-row sm:justify-end">
                              <Button variant="ghost" size="sm" aria-label={`Change ${label}`} onClick={() => setOpen({ name: "line", sheet: s, line: l })}><Pencil aria-hidden /></Button>
                              <Button variant="ghost" size="sm" aria-label={`Copy ${label} to another role`} onClick={() => setOpen({ name: "line", sheet: s, line: l, copy: true })}><Copy aria-hidden /></Button>
                              <Button variant="ghost" size="sm" aria-label={`Delete ${label}`} onClick={() => setOpen({ name: "delete", title: "Delete this price?", words: `${label}. Days that used it then follow an earlier price, or have none. This also changes reports of the past.`, run: () => deleteClaimLine(l.id) })}><Trash2 aria-hidden /></Button>
                            </div>
                          )}
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </section>
        );
      })}

      {clients.length > 0 && (
        <section aria-label="Clients" className="space-y-3 rounded-xl border bg-card p-5 text-sm">
          <h2 className="text-lg font-semibold">Clients</h2>
          <ul className="flex flex-wrap gap-2">
            {clients.map((c) => (
              <li key={c.id} className="flex items-center rounded-full border py-0.5 pr-1 pl-4">
                <span className="font-medium">{c.name}</span>
                {canEdit && (
                  <>
                    <Button variant="ghost" size="sm" aria-label={`Rename ${c.name}`} onClick={() => setOpen({ name: "client", client: c })}><Pencil aria-hidden /></Button>
                    <Button variant="ghost" size="sm" aria-label={`Delete ${c.name}`} onClick={() => setOpen({ name: "delete", title: `Delete ${c.name}?`, words: "A client that still has claim sheets cannot be deleted.", run: () => deleteClient(c.id) })}><Trash2 aria-hidden /></Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        </section>
      )}

      {open?.name === "client" && (
        <FormDialog title={`Rename ${open.client?.name}`} submitLabel="Save" pending={pending} onClose={close} onSubmit={(v) => run(() => saveClaims({ clients: [{ id: open.client!.id, name: v.name }] }), "Client saved", close)}>
          <Field label="Name" name="name" required maxLength={120} defaultValue={open.client?.name} />
        </FormDialog>
      )}
      {open?.name === "sheet" && <SheetDialog sheet={open.sheet} setup={setup} pending={pending} onClose={close} onSave={(input) => run(() => saveClaims(input), "Claim sheet saved", close)} />}
      {open?.name === "line" && (
        <LineDialog key={`${open.line?.id} ${open.copy}`} sheet={open.sheet} line={open.line} copy={open.copy} setup={setup} today={today} pending={pending} onClose={close} onSave={(line) => run(() => saveClaims({ lines: [line] }), `Saved. The price counts from ${formatDate(line.from_date)}`, close)} />
      )}
      {open?.name === "delete" && <FormDialog title={open.title} description={open.words} submitLabel="Delete" destructive pending={pending} pendingLabel="Deleting…" onClose={close} onSubmit={() => run(open.run, "Deleted", close)} />}
      {open?.name === "upload" && (
        <ExcelUpload
          title="Upload claim sheets" pending={pending} onClose={close}
          description="Download the Excel file here, fill it in, and upload it again. You see every change before it is saved. Prices, sheets and packages that are not in the file stay as they are."
          read={(file) => { const parsed = parseClaims(file, setup); return { ...parsed, changes: claimChanges(parsed, setup), warnings: [] }; }}
          onSave={({ clients: c, sheets: s, packages: p, lines: l }) => run(() => saveClaims({ clients: c, sheets: s, packages: p, lines: l }), "The claim sheets are saved", close)}
        />
      )}
    </>
  );
}

function SheetDialog({ sheet, setup, pending, onSave, onClose }: { sheet: ClaimSheet | null; setup: ClaimSetup; pending: boolean; onSave: (input: Partial<ClaimsInput>) => void; onClose: () => void }) {
  const { clients, packages, sheets } = setup;
  const [client, setClient] = useState(sheet?.client_id ?? clients[0]?.id ?? NEW);
  const before = packages.filter((p) => sheet && p.sheet_id === sheet.id).map((p) => p.id);
  const [chosen, setChosen] = useState(before);
  const moved = packages.filter((p) => chosen.includes(p.id) && p.sheet_id && p.sheet_id !== sheet?.id);
  return (
    <FormDialog
      title={sheet ? `Change ${sheet.name}` : "Add a claim sheet"} description={sheet ? undefined : "The prices come next."} submitLabel="Save" pending={pending} onClose={onClose}
      onSubmit={(v) => {
        const [name, billed] = [v.name.trim(), client === NEW ? v.client.trim() : clients.find((c) => c.id === client)!.name];
        onSave({
          ...(client === NEW && { clients: [{ name: billed }] }), sheets: [{ ...(sheet && { id: sheet.id }), name, client: billed }],
          packages: [...chosen.filter((p) => !before.includes(p)).map((p) => ({ package_id: p, sheet: name })), ...before.filter((p) => !chosen.includes(p)).map((p) => ({ package_id: p, sheet: null }))],
        });
      }}
    >
      <Field label="Name of the claim sheet" name="name" required maxLength={120} defaultValue={sheet?.name} placeholder="ABC-02" />
      <Choice label="Client you bill" value={client} onChange={(e) => setClient(e.target.value)} options={{ ...Object.fromEntries(clients.map((c) => [c.id, c.name])), [NEW]: "+ New client" }} />
      {client === NEW && <Field label="Name of the new client" name="client" required maxLength={120} />}
      <MultiSelect
        label="Packages claimed on this sheet" all="None yet" className="space-y-1.5 text-sm font-medium" value={chosen} onChange={setChosen}
        options={packages.filter((p) => p.is_active || p.sheet_id).map((p) => ({ value: p.id, label: [p.code, p.site, p.sheet_id && p.sheet_id !== sheet?.id && `now on ${sheets.find((s) => s.id === p.sheet_id)?.name}`].filter(Boolean).join(", ") }))}
      />
      {moved.length > 0 && <p role="status" className="text-sm text-muted-foreground">{moved.map((p) => p.code).join(", ")} will move to this sheet, for the days of the past too.</p>}
    </FormDialog>
  );
}

const number = (s: string | undefined) => (s === undefined || s.trim() === "" ? null : Number(s.replaceAll(",", "")));
const typed = (n: number | null | undefined) => (n === null || n === undefined ? "" : String(Number(n)));
function LineDialog({ sheet, line, copy, setup, today, pending, onSave, onClose }: { sheet: ClaimSheet; line: ClaimLine | null; copy?: boolean; setup: ClaimSetup; today: string; pending: boolean; onSave: (line: ClaimLineInput) => void; onClose: () => void }) {
  const { roles } = setup;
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
      wide title={`${editing ? "Change a price" : "Add a price"} on ${sheet.name}`} submitLabel="Save" pending={pending} onClose={onClose}
      onSubmit={(v) => {
        const parsed = claimLineSchema.safeParse({
          ...(editing && !(later && keep) && { id: line.id }), sheet: sheet.name, role_id: v.role || null, name: v.name || null, basis, price: number(v.price), day_hours: works ? number(v.day_hours) : 8, month_days: number(v.month_days),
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
            label="Role" name="role" defaultValue={copy ? "" : (line?.role_id ?? "")} options={{ "": "Other roles without a price", ...Object.fromEntries(roles.filter((r) => r.is_active || r.id === line?.role_id).map((r) => [r.id, r.name])) }}
            hint="A role that is missing here can be added on the Trades page."
          />
        )}
        <Field label={works ? "Description on the claim" : "What the charge is for"} name="name" required={!works} maxLength={200} defaultValue={copy ? "" : (line?.name ?? "")} placeholder={works ? "As the role" : "Toiletries and sanitary bins"} />
        <Field label="Item code" name="code" maxLength={60} defaultValue={copy ? "" : (line?.code ?? "")} />
      </div>
      <div className="grid grid-cols-2 items-start gap-4 sm:grid-cols-4">
        <Field label="Price ($)" name="price" required inputMode="decimal" value={price} onChange={(e) => setPrice(e.target.value)} />
        {works && <Field label="Hours in a day" name="day_hours" required inputMode="decimal" value={hours} onChange={(e) => setHours(e.target.value)} />}
        {basis === "month" && <Field label="Days in a month" name="month_days" inputMode="decimal" value={monthDays} onChange={(e) => setMonthDays(e.target.value)} hint="Empty: its working days" />}
        {works && <Field label="Overtime ($ an hour)" name="ot_price" inputMode="decimal" defaultValue={typed(line?.ot_price)} hint="Empty: a normal hour" />}
      </div>
      {works && known && (
        <p role="status" className="text-sm text-muted-foreground">
          {basis === "month" && !(Number(monthDays) > 0) ? "Someone who works every Monday to Saturday that is no public holiday is claimed at the full price." : `${basis === "month" ? `${money(perDay)} for each day worked, ` : ""}${money(perHour)} for a normal hour. Hours after ${hours} in a day are overtime.`}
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
