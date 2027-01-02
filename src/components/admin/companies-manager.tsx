"use client";

import { Building2, Pencil, Plus, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { deleteCompany, saveCompany, setCompanyActive } from "@/app/admin/account-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Switch } from "@/components/ui/switch";
import type { Company } from "@/lib/database.types";
import { shrinkLogo } from "@/lib/logo-client";

export type CompanyRow = Company & {
  logoLink: string | null;
  /** Active workers whose work permit it holds, and those it pays. */
  employs: number;
  pays: number;
  /** Those it was chosen for. Admins of all companies are not listed. */
  admins: string[];
};
type DialogState = { name: "edit"; company: CompanyRow | null } | { name: "delete"; company: CompanyRow } | null;
const people = (n: number) => `${n} ${n === 1 ? "worker" : "workers"}`;

export function CompaniesManager({ companies }: { companies: CompanyRow[] }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Companies</h1>
        <Button onClick={() => setOpen({ name: "edit", company: null })}><Plus aria-hidden /> Add company</Button>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        Each worker has a Work Permit company and a payout company, which can be the same. The payout company&apos;s logo goes on the timecard, and the Work Permit company&apos;s on the payslip. Only Super Admins see this page.
      </p>
      {companies.length === 0 && <p className="rounded-xl border bg-card py-12 text-center text-muted-foreground">No companies yet.</p>}
      <ul className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
        {companies.map((c) => (
          <li key={c.id} className="flex flex-col gap-4 rounded-xl border bg-card p-5">
            <Logo src={c.logoLink} name={c.name} />
            <div className={c.is_active ? "flex-1" : "flex-1 text-muted-foreground"}>
              <h2 className="text-lg font-semibold break-words">{c.name}</h2>
              {c.legal_name && <p className="text-sm break-words">On payslips: {c.legal_name}</p>}
              {c.is_subcontractor && <p className="text-sm font-medium">Subcontractor</p>}
              <p className="text-sm">Work Permit company of {people(c.employs)}</p>
              <p className="text-sm">Payout company of {people(c.pays)}</p>
              <p className="mt-2 text-sm text-muted-foreground">
                {c.admins.length > 0 ? `Looked after by ${c.admins.join(", ")}` : "No admin of its own. Admins of all companies look after it."}
              </p>
            </div>
            <div className="flex items-center gap-2">
              <Switch
                aria-label={`${c.name} is active`} className="mr-auto" checked={c.is_active} disabled={pending}
                onCheckedChange={(on) => run(() => setCompanyActive(c.id, on), `${c.name} is ${on ? "on" : "off"}`)}
              />
              <Button variant="outline" size="icon" aria-label={`Edit ${c.name}`} onClick={() => setOpen({ name: "edit", company: c })}><Pencil aria-hidden /></Button>
              <Button variant="outline" size="icon" aria-label={`Delete ${c.name}`} onClick={() => setOpen({ name: "delete", company: c })}><Trash2 aria-hidden /></Button>
            </div>
          </li>
        ))}
      </ul>
      {open?.name === "edit" && <CompanyDialog company={open.company} onClose={close} />}
      {open?.name === "delete" && (
        <FormDialog
          title={`Delete ${open.company.name}?`} description="Its logo is deleted too. A company that a worker still has cannot be deleted: switch it off instead."
          submitLabel="Delete" destructive pending={pending} onClose={close}
          onSubmit={() => run(() => deleteCompany(open.company.id), `${open.company.name} deleted`, close)}
        />
      )}
    </>
  );
}

function Logo({ src, name }: { src: string | null; name: string }) {
  return (
    <div className="flex h-28 items-center justify-center overflow-hidden rounded-lg border bg-white p-3 text-slate-500">
      {src ? (
        // eslint-disable-next-line @next/next/no-img-element -- a private link that expires, so it cannot be optimised
        <img src={src} alt={`Logo of ${name}`} className="max-h-full max-w-full object-contain" />
      ) : (
        <span className="flex items-center gap-2 text-sm"><Building2 aria-hidden className="size-5" /> No logo yet</span>
      )}
    </div>
  );
}

function CompanyDialog({ company: c, onClose }: { company: CompanyRow | null; onClose: () => void }) {
  const { pending, run } = useAction();
  /** A new logo, "remove", or null while it stays the same. */
  const [logo, setLogo] = useState<{ blob: Blob; url: string } | "remove" | null>(null);
  const [reading, setReading] = useState(false);
  const url = logo && logo !== "remove" ? logo.url : null;
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const shown = url ?? (logo === "remove" ? null : (c?.logoLink ?? null));
  return (
    <FormDialog
      title={c ? `Edit ${c.name}` : "Add company"} submitLabel={c ? "Save changes" : "Add company"} pending={pending} disabled={reading} onClose={onClose}
      onSubmit={(v) => {
        const form = new FormData();
        form.set("name", v.name);
        form.set("legal_name", v.legal_name);
        if (logo === "remove") form.set("logo", "remove");
        else if (logo) form.set("logo", logo.blob, "logo.png");
        run(() => saveCompany(c?.id ?? null, form), c ? "Changes saved" : `${v.name.trim()} added`, onClose);
      }}
    >
      <Field label="Company name" name="name" required maxLength={120} defaultValue={c?.name} hint={c ? "A new name shows on every worker who has this company." : undefined} />
      <Field label="Name on payslips" name="legal_name" maxLength={200} defaultValue={c?.legal_name ?? ""} hint="The full registered name of the employer. Empty: the name above." />
      <Logo src={shown} name={c?.name ?? "the company"} />
      <Field
        label={shown ? "Change the logo" : "Logo"} type="file" accept="image/png,image/jpeg,image/webp,image/svg+xml"
        hint="PNG with a clear background looks best on the timecard."
        onChange={async (e) => {
          const file = e.currentTarget.files?.[0];
          if (!file) return;
          setReading(true);
          const blob = await shrinkLogo(file);
          setReading(false);
          if (blob) setLogo({ blob, url: URL.createObjectURL(blob) });
          else toast.error("The logo could not be read. Choose another picture.");
        }}
      />
      {shown && <Button type="button" variant="outline" onClick={() => setLogo(c?.logo ? "remove" : null)}>Remove the logo</Button>}
    </FormDialog>
  );
}
