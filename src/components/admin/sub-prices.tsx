"use client";

import { Plus, Upload } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { deleteSubLine, saveSubLines, setSubcontractor } from "@/app/admin/sub-actions";
import { FormDialog } from "@/components/admin/form-dialog";
import { count, LINK, Nothing } from "@/components/admin/money-parts";
import { Choice, ExcelDownload, ExcelUpload, Tick } from "@/components/admin/pay-parts";
import { DELETED_PRICE, endedOn, PriceDialog, PriceTable } from "@/components/admin/price-parts";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { lineChanges } from "@/lib/claims-excel";
import type { ClaimLineInput } from "@/lib/claims-schema";
import type { ClaimLine } from "@/lib/database.types";
import { formatDate } from "@/lib/dates";
import { parseSubs, subSheets, type SubSetup, withWorkers } from "@/lib/subs-excel";

type Sub = { id: string; name: string };
type DialogState =
  | { name: "add" | "upload" }
  | { name: "line"; sub: Sub; line: ClaimLine | null; copy?: boolean }
  | { name: "confirm"; title: string; words: string; label: string; done: string; run: () => ReturnType<typeof deleteSubLine> }
  | null;

/** The prices of subcontractors, like the claim sheets of clients. */
export function SubPrices({ setup, today }: { setup: SubSetup; today: string }) {
  const { subs, others, roles, workers, lines } = setup;
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const [earlier, setEarlier] = useState(false);
  const close = () => setOpen(null);
  const ended = endedOn(lines, today);
  const names = withWorkers(setup);
  const own = workers.map((w) => w.id);
  const save = (list: ClaimLineInput[], words: string) => run(() => saveSubLines(list, own.filter((id) => list.some((l) => l.role_id === id))), words, close);
  const without = subs.filter((s) => workers.some((w) => w.sub_id === s.id && w.is_active) && !lines.some((l) => l.sheet_id === s.id && l.basis !== "fixed" && !ended(l)));

  return (
    <>
      <p className="max-w-3xl text-muted-foreground">
        What you pay each subcontractor, with a price for each role, or for one worker. The hours come from the timecards. Workers belong to a subcontractor by their payout company, and have no payslip here.
      </p>
      <div className="flex flex-wrap items-center gap-2">
        <Button onClick={() => setOpen({ name: "add" })}><Plus aria-hidden /> Add a subcontractor</Button>
        <ExcelDownload name="subcontractor-prices" count={lines.length} of="price" disabled={subs.length === 0} sheets={() => subSheets(setup)} />
        <Button variant="outline" disabled={subs.length === 0} onClick={() => setOpen({ name: "upload" })}><Upload aria-hidden /> Upload Excel</Button>
        {lines.some(ended) && <div className="ml-2"><Tick label="Show ended prices" checked={earlier} onChange={(e) => setEarlier(e.target.checked)} /></div>}
      </div>
      {without.length > 0 && (
        <p role="status" className="max-w-3xl rounded-lg border border-caution bg-card px-4 py-3 text-sm"><span className="font-semibold">{without.length === 1 ? "1 subcontractor has" : `${without.length} subcontractors have`} workers but no price,</span> so their cost is not known: {without.map((s) => s.name).join(", ")}.</p>
      )}
      {subs.length === 0 && <Nothing>No subcontractors yet. Choose the first company here.</Nothing>}

      {subs.map((s) => {
        const mine = lines.filter((l) => l.sheet_id === s.id && (earlier || !ended(l)));
        const active = workers.filter((w) => w.sub_id === s.id && w.is_active).length;
        return (
          <section key={s.id} aria-label={s.name} className="space-y-4 rounded-xl border bg-card p-5 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div><h2 className="text-lg font-semibold">{s.name}</h2><p className="text-muted-foreground">{count(active, "active worker")}</p></div>
              <div className="flex flex-wrap gap-2">
                <Button variant="outline" size="sm" aria-label={`Add a price to ${s.name}`} onClick={() => setOpen({ name: "line", sub: s, line: null })}><Plus aria-hidden /> Add a price</Button>
                <Button
                  variant="ghost" size="sm" aria-label={`${s.name} is not a subcontractor`}
                  onClick={() => setOpen({ name: "confirm", title: `Is ${s.name} not a subcontractor?`, words: "Its workers then count as your own, and need a rule set and a rate under Workers' pay. This also changes reports of the past. The prices are kept, for when it becomes one again.", label: "Make them own workers", done: `${s.name} is not a subcontractor any more`, run: () => setSubcontractor(s.id, false) })}
                >
                  Not a subcontractor
                </Button>
              </div>
            </div>
            <PriceTable
              lines={mine} names={names} sheet={s.name} today={today} ended={ended} canEdit onChange={(line, copy) => setOpen({ name: "line", sub: s, line, copy })}
              onDelete={(l, label) => setOpen({ name: "confirm", title: "Delete this price?", words: `${label}. ${DELETED_PRICE}`, label: "Delete", done: "Deleted", run: () => deleteSubLine(l.id) })}
            />
          </section>
        );
      })}

      {open?.name === "add" && (
        <FormDialog
          title="Add a subcontractor" description="Everyone with this payout company, or without one and with this Work Permit company, is then paid by the subcontractor: from the first month, also in reports of the past." submitLabel="Add" pending={pending} disabled={others.length === 0} onClose={close}
          onSubmit={(v) => run(() => setSubcontractor(v.company, true), "Added. Now enter its prices", close)}
        >
          <Choice label="Company" name="company" required options={{ "": "Choose", ...Object.fromEntries(others.map((c) => [c.id, c.name])) }} />
          <p className="text-sm text-muted-foreground">A company that is missing here is added by a Super Admin on the <Link href="/admin/companies" className={LINK}>Companies page</Link>.</p>
        </FormDialog>
      )}
      {open?.name === "line" && (
        <PriceDialog
          key={`${open.line?.id} ${open.copy}`} sheet={open.sub.name} line={open.line} copy={open.copy} today={today} pending={pending} onClose={close} label="Role or worker"
          options={{
            "": "Other roles without a price", ...Object.fromEntries(roles.filter((r) => r.is_active || r.id === open.line?.role_id).map((r) => [r.id, r.name])),
            ...Object.fromEntries(workers.filter((w) => (w.sub_id === open.sub.id && w.is_active) || w.id === open.line?.role_id).map((w) => [w.id, `Only ${w.name} (${w.code})`])),
          }}
          onSave={(line) => save([line], `Saved. The price counts from ${formatDate(line.from_date)}`)}
        />
      )}
      {open?.name === "confirm" && <FormDialog title={open.title} description={open.words} submitLabel={open.label} destructive pending={pending} onClose={close} onSubmit={() => run(open.run, open.done, close)} />}
      {open?.name === "upload" && (
        <ExcelUpload
          title="Upload subcontractor prices" pending={pending} onClose={close}
          description="Download the Excel file here, fill it in, and upload it again. You see every change before it is saved. Prices that are not in the file stay as they are."
          read={(file) => { const parsed = parseSubs(file, setup); return { ...parsed, changes: lineChanges(parsed.lines, lines, names), warnings: [] }; }}
          onSave={({ lines: list }) => save(list, "The prices are saved")}
        />
      )}
    </>
  );
}
