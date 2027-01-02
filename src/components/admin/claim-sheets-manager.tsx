"use client";

import { Pencil, Plus, Trash2, Upload } from "lucide-react";
import { useState } from "react";
import { deleteClaimLine, deleteClaimSheet, deleteClient, saveClaims } from "@/app/admin/claim-actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect } from "@/components/admin/multi-select";
import { Choice, ExcelDownload, ExcelUpload, Tick } from "@/components/admin/pay-parts";
import { DELETED_PRICE, endedOn, PriceDialog, PriceTable } from "@/components/admin/price-parts";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { claimChanges, type ClaimSetup, parseClaims, setupSheets } from "@/lib/claims-excel";
import type { ClaimsInput } from "@/lib/claims-schema";
import type { ClaimLine, ClaimSheet, Client } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";

type DialogState =
  | { name: "client"; client: Client | null }
  | { name: "sheet"; sheet: ClaimSheet | null }
  | { name: "line"; sheet: ClaimSheet; line: ClaimLine | null; /** A new line that starts like this one. */ copy?: boolean }
  | { name: "delete"; title: string; words: string; run: () => ReturnType<typeof deleteClient> }
  | { name: "upload" }
  | null;
const NEW = "new";
export function ClaimSheetsManager({ setup, today }: { setup: ClaimSetup; today: string }) {
  const { clients, packages, sheets, lines, roles } = setup;
  const { allCompanies: canEdit } = useAccess();
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [earlier, setEarlier] = useState(false);
  const close = () => setOpen(null);
  const ended = endedOn(lines, today);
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
            <PriceTable
              lines={shown} names={roles} sheet={s.name} today={today} ended={ended} canEdit={canEdit} withOrder
              onChange={(line, copy) => setOpen({ name: "line", sheet: s, line, copy })}
              onDelete={(l, label) => setOpen({ name: "delete", title: "Delete this price?", words: `${label}. ${DELETED_PRICE}`, run: () => deleteClaimLine(l.id) })}
            />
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
        <PriceDialog
          key={`${open.line?.id} ${open.copy}`} sheet={open.sheet.name} line={open.line} copy={open.copy} today={today} pending={pending} withOrder onClose={close}
          label="Role" options={{ "": "Other roles without a price", ...Object.fromEntries(roles.filter((r) => r.is_active || r.id === open.line?.role_id).map((r) => [r.id, r.name])) }}
          onSave={(line) => run(() => saveClaims({ lines: [line] }), `Saved. The price counts from ${formatDate(line.from_date)}`, close)}
        />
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
