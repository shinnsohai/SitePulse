"use client";

import { Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { deleteClaimRate, deleteClient, saveClaims } from "@/app/admin/claim-actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect, SHORT } from "@/components/admin/multi-select";
import { NativeSelect } from "@/components/admin/native-select";
import { Choice, ExcelDownload, ExcelUpload, nextMonth, Tick } from "@/components/admin/pay-parts";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { claimChanges, type ClaimSetup, parseClaims, RATE_FIELDS, type RateField, rateSheets, sortRates } from "@/lib/claims-excel";
import { claimRateSchema, type ClaimRateInput } from "@/lib/claims-schema";
import type { ClaimRate, Client } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { FIRST_PAY_DAY, money } from "@/lib/pay";

type DialogState =
  | { name: "client"; client: Client | null; /** The package to bill to the new client. */ pkg?: ClaimSetup["packages"][number]; /** Go on to the first rate after this. */ thenRate?: boolean }
  | { name: "rate"; rate: ClaimRate | null }
  | { name: "delete"; title: string; words: string; run: () => ReturnType<typeof deleteClient> }
  | { name: "upload" }
  | null;
const NEW = "new";
const FIELDS = Object.keys(RATE_FIELDS) as RateField[];

export function ClaimRatesManager({ setup, today }: { setup: ClaimSetup; today: string }) {
  const { clients, packages, roles } = setup;
  const { allCompanies: canEdit } = useAccess();
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [only, setOnly] = useState<string[]>([]);
  const [earlier, setEarlier] = useState(false);
  const close = () => setOpen(null);

  const rates = sortRates(setup.rates, setup);
  /** The day that the next rate for the same work takes over. */
  const endOf = (r: ClaimRate) => rates.find((x) => x.client_id === r.client_id && x.package_id === r.package_id && x.role_id === r.role_id && x.from_date > r.from_date)?.from_date;
  const ended = (r: ClaimRate) => (endOf(r) ?? "9999") <= today;
  const shown = rates.filter((r) => (only.length === 0 || only.includes(r.client_id)) && (earlier || !ended(r)));
  const client = (id: string) => clients.find((c) => c.id === id)?.name;
  const places = packages.filter((p) => p.is_active || p.client_id);
  const without = places.filter((p) => !p.client_id).length;

  return (
    <>
      <p className="max-w-3xl text-muted-foreground">
        What you charge your clients for an hour of work. Choose the client of each package, then enter a rate for each role. Every rate has a start date, so the days before it keep the old rate.
      </p>
      <SharedListNote />
      <div className="flex flex-wrap gap-2">
        {canEdit && <Button onClick={() => setOpen(clients.length === 0 ? { name: "client", client: null, thenRate: true } : { name: "rate", rate: null })}><Plus aria-hidden /> Add a rate</Button>}
        <ExcelDownload name="claim-rates" count={rates.length} of="claim rate" sheets={() => rateSheets(setup)} />
        {canEdit && <Button variant="outline" onClick={() => setOpen({ name: "upload" })}><Upload aria-hidden /> Upload Excel</Button>}
      </div>

      <section aria-label="Clients" className="space-y-4 rounded-xl border bg-card p-5 text-sm">
        <div className="flex flex-wrap items-start justify-between gap-3">
          <div>
            <h2 className="text-lg font-semibold">Clients and their packages</h2>
            <p className="text-muted-foreground">{clients.length === 0 ? "Start by adding the clients you bill, here or from the list of a package." : without > 0 ? `${without} ${without === 1 ? "package has" : "packages have"} no client yet, so nothing can be claimed there.` : "Every package has a client."}</p>
          </div>
          {canEdit && <Button variant="outline" onClick={() => setOpen({ name: "client", client: null })}><Plus aria-hidden /> Add a client</Button>}
        </div>
        {clients.length > 0 && (
          <ul aria-label="Clients" className="flex flex-wrap gap-2">
            {clients.map((c) => (
              <li key={c.id} className="flex items-center rounded-full border py-0.5 pr-1 pl-4">
                <span className="font-medium">{c.name}</span>
                {canEdit && (
                  <>
                    <Button variant="ghost" size="sm" aria-label={`Rename ${c.name}`} onClick={() => setOpen({ name: "client", client: c })}><Pencil aria-hidden /></Button>
                    <Button variant="ghost" size="sm" aria-label={`Delete ${c.name}`} onClick={() => setOpen({ name: "delete", title: `Delete ${c.name}?`, words: "A client that still has packages or rates cannot be deleted.", run: () => deleteClient(c.id) })}><Trash2 aria-hidden /></Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {places.map((p) => (
            <li key={p.id} className="space-y-2 rounded-lg border p-3">
              <p className="font-medium">{p.code}<span className="block font-normal text-muted-foreground">{[p.name, p.site].filter(Boolean).join(", ")}</span></p>
              <NativeSelect
                aria-label={`Client of ${p.code}`} disabled={!canEdit || pending} value={p.client_id ?? ""}
                onChange={(e) => { if (e.target.value === NEW) return setOpen({ name: "client", client: null, pkg: p }); const name = client(e.target.value) ?? null; run(() => saveClaims({ packages: [{ package_id: p.id, client: name }] }), name ? `${p.code} is billed to ${name}` : `${p.code} has no client`); }}
              >
                <option value="">No client</option>
                {clients.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
                {canEdit && <option value={NEW}>+ New client</option>}
              </NativeSelect>
            </li>
          ))}
        </ul>
      </section>

      <section aria-label="Claim rates" className="space-y-4 rounded-xl border bg-card p-5 text-sm">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div className="max-w-xl">
            <h2 className="text-lg font-semibold">Claim rates</h2>
            <p className="text-muted-foreground">Dollars an hour. When several rates fit, the one for the role counts before the one for all roles, and the one for the package before the one for all packages.</p>
          </div>
          <div className="flex flex-wrap items-end gap-4">
            <Tick label="Show earlier rates" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} />
            <MultiSelect label="Client" all="All clients" className={SHORT} options={clients.map((c) => ({ value: c.id, label: c.name }))} value={only} onChange={setOnly} />
          </div>
        </div>
        {shown.length === 0 ? <p className="text-muted-foreground">No claim rates yet. Add one here, or fill in the Excel file.</p> : (
          <Table>
            <TableHeader><TableRow><TableHead>Client</TableHead><TableHead>Package</TableHead><TableHead>Role</TableHead><TableHead>From</TableHead>{FIELDS.map((f) => <TableHead key={f} className="text-right">{RATE_FIELDS[f]}</TableHead>)}<TableHead /></TableRow></TableHeader>
            <TableBody>
              {shown.map((r) => {
                const [where, role] = [packages.find((p) => p.id === r.package_id)?.code, roles.find((x) => x.id === r.role_id)?.name];
                const label = [client(r.client_id), where ?? "all packages", role ?? "all roles"].join(", ");
                return (
                  <TableRow key={r.id}>
                    <TableCell className="font-medium">{client(r.client_id)}</TableCell>
                    <TableCell>{where ?? "All packages"}</TableCell>
                    <TableCell>{role ?? "All other roles"}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatDate(r.from_date)} {ended(r) ? <Badge variant="secondary">Ended</Badge> : r.from_date > today && <Badge variant="outline">Later</Badge>}</TableCell>
                    {FIELDS.map((f) => <TableCell key={f} className="text-right tabular-nums">{r[f] === null ? <span className="text-muted-foreground">{{ nt: "", ot: "as NT", bonus: "as OT", sunday: "as usual", holiday: "as usual" }[f]}</span> : money(Number(r[f]))}</TableCell>)}
                    <TableCell className="text-right whitespace-nowrap">
                      {canEdit && (
                        <>
                          <Button variant="ghost" size="sm" aria-label={`Change ${label} from ${formatDate(r.from_date)}`} onClick={() => setOpen({ name: "rate", rate: r })}><Pencil aria-hidden /></Button>
                          <Button
                            variant="ghost" size="sm" aria-label={`Delete ${label} from ${formatDate(r.from_date)}`}
                            onClick={() => setOpen({ name: "delete", title: "Delete this rate?", words: `${label}, from ${formatDate(r.from_date)}. Days that used it then follow the rate before it, or have no rate. This also changes reports of the past.`, run: () => deleteClaimRate(r.id) })}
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

      {open?.name === "client" && (
        <FormDialog
          title={open.client ? `Rename ${open.client.name}` : "Add a client"} submitLabel={open.thenRate ? "Save and go on" : "Save"} pending={pending} onClose={close}
          description={open.thenRate ? "A rate belongs to a client, so add the first client you bill. The rate comes next." : open.pkg && `${open.pkg.code} will be billed to this client.`}
          onSubmit={(v) => run(
            () => saveClaims({ clients: [{ ...(open.client && { id: open.client.id }), name: v.name }], ...(open.pkg && { packages: [{ package_id: open.pkg.id, client: v.name }] }) }),
            open.pkg ? `${open.pkg.code} is billed to ${v.name}` : "Client saved",
            () => setOpen(open.thenRate ? { name: "rate", rate: null } : null),
          )}
        >
          <Field label="Name" name="name" required maxLength={120} defaultValue={open.client?.name} />
        </FormDialog>
      )}
      {open?.name === "rate" && clients.length > 0 && <RateDialog rate={open.rate} setup={setup} today={today} pending={pending} onClose={close} onSave={(rate) => run(() => saveClaims({ rates: [rate] }), `Saved. The rate counts from ${formatDate(rate.from_date)}`, close)} />}
      {open?.name === "delete" && <FormDialog title={open.title} description={open.words} submitLabel="Delete" destructive pending={pending} pendingLabel="Deleting…" onClose={close} onSubmit={() => run(open.run, "Deleted", close)} />}
      {open?.name === "upload" && (
        <ExcelUpload
          title="Upload claim rates" pending={pending} onClose={close}
          description="Download the Excel file here, fill it in, and upload it again. You see every change before it is saved. Rates and packages that are not in the file stay as they are."
          read={(sheets) => { const parsed = parseClaims(sheets, setup); return { ...parsed, changes: claimChanges(parsed, setup), warnings: [] }; }}
          onSave={({ clients: c, packages: p, rates: r }) => run(() => saveClaims({ clients: c, packages: p, rates: r }), "The claim rates are saved", close)}
        />
      )}
    </>
  );
}

const number = (s: string) => (s.trim() === "" ? null : Number(s));
function RateDialog({ rate, setup, today, pending, onSave, onClose }: { rate: ClaimRate | null; setup: ClaimSetup; today: string; pending: boolean; onSave: (rate: ClaimRateInput) => void; onClose: () => void }) {
  const { clients, packages, roles } = setup;
  const [clientId, setClientId] = useState(rate?.client_id ?? clients[0].id);
  const [from, setFrom] = useState(rate ? (rate.from_date > today ? rate.from_date : nextMonth(today)) : `${today.slice(0, 7)}-01`);
  const [problem, setProblem] = useState<string | null>(null);
  const mine = packages.filter((p) => p.client_id === clientId || p.id === rate?.package_id);
  return (
    <FormDialog
      wide title={rate ? "Change a claim rate" : "Add a claim rate"} submitLabel="Save" pending={pending} onClose={onClose}
      onSubmit={(v) => {
        const parsed = claimRateSchema.safeParse({
          client: clients.find((c) => c.id === clientId)?.name ?? "", package_id: (rate ? rate.package_id : v.package) || null, role_id: (rate ? rate.role_id : v.role) || null, from_date: from,
          ...Object.fromEntries(FIELDS.map((f) => [f, number(v[f])])),
        });
        setProblem(parsed.success ? null : parsed.error.issues[0].message);
        if (parsed.success) onSave(parsed.data);
      }}
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Choice label="Client" disabled={Boolean(rate)} value={clientId} onChange={(e) => setClientId(e.target.value)} options={Object.fromEntries(clients.map((c) => [c.id, c.name]))} />
        <Choice label="Package" name="package" disabled={Boolean(rate)} defaultValue={rate?.package_id ?? ""} options={{ "": "All packages of this client", ...Object.fromEntries(mine.map((p) => [p.id, p.code])) }} />
        <Choice label="Role" name="role" disabled={Boolean(rate)} defaultValue={rate?.role_id ?? ""} options={{ "": "All roles without their own rate", ...Object.fromEntries(roles.filter((r) => r.is_active || r.id === rate?.role_id).map((r) => [r.id, r.name])) }} />
        <Field label="This rate starts on" type="date" required min={FIRST_PAY_DAY} value={from} onChange={(e) => setFrom(e.target.value)} hint={rate && from > rate.from_date ? "Days before it keep the old rate." : from <= today ? "Days since then are claimed at this rate too." : undefined} />
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-1 font-semibold">Dollars an hour</legend>
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
          {FIELDS.map((f) => <Field key={f} name={f} label={RATE_FIELDS[f]} inputMode="decimal" required={f === "nt"} defaultValue={rate?.[f] == null ? "" : String(Number(rate[f]))} />)}
        </div>
        <p className="text-sm text-muted-foreground">OT left empty is charged as NT, and Bonus left empty as OT. A Sunday or public holiday rate counts for all hours of that day; left empty, the day is charged like any other.</p>
      </fieldset>
      {problem && <p role="alert" className="rounded-lg border border-destructive p-3 text-sm">{problem}</p>}
    </FormDialog>
  );
}
