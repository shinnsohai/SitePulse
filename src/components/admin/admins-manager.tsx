"use client";

import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { addAdmin, removeAdmin, resetAdminPassword, updateAdmin } from "@/app/admin/account-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect } from "@/components/admin/multi-select";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { Company } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";

export type AdminAccount = {
  id: string;
  name: string;
  email: string;
  isSuper: boolean;
  /** IDs of the companies whose workers they see. */
  companies: "all" | string[];
  /** Sees and sets pay. */
  payroll: boolean;
  /** They have not chosen their own password yet. */
  mustChangePassword: boolean;
  hasSignature: boolean;
  lastSignIn: string | null;
};
type DialogState = { name: "add" } | { name: "edit" | "password" | "remove"; admin: AdminAccount } | null;

const PASSWORD = {
  name: "password", type: "text", required: true, minLength: 8, maxLength: 72, autoComplete: "off",
  hint: "At least 8 characters. Tell them yourself: the app sends no email. They choose their own when they sign in.",
} as const;

export function AdminsManager({ admins, myId, companies }: { admins: AdminAccount[]; myId: string; companies: Company[] }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);
  const chosen = (form: FormData) => (form.has("all_companies") ? "all" : form.getAll("companies").map(String));
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Admins</h1>
        <Button onClick={() => setOpen({ name: "add" })}><Plus aria-hidden /> Add admin</Button>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        Admins run attendance, workers and timecards. A Super Admin can also manage admins and companies. An admin with chosen companies sees only workers whose Work Permit company or payout company is one of them. Only Super Admins see this page.
      </p>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Role</TableHead>
              <TableHead>Companies</TableHead>
              <TableHead>E-sign</TableHead>
              <TableHead>Last sign-in</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {admins.map((a) => {
              const name = a.name || a.email;
              return (
                <TableRow key={a.id}>
                  <TableCell>
                    <span className="font-medium">{name}</span>{a.id === myId && " (you)"}
                    <span className="block text-muted-foreground">{a.email}</span>
                  </TableCell>
                  <TableCell><Badge variant={a.isSuper ? "default" : "outline"}>{a.isSuper ? "Super Admin" : "Admin"}</Badge>{!a.isSuper && a.payroll && <Badge variant="outline" className="ml-1.5">Payroll</Badge>}</TableCell>
                  <TableCell className="max-w-72 whitespace-normal"><CompanyNames value={a.companies} companies={companies} /></TableCell>
                  <TableCell className={a.hasSignature ? undefined : "text-muted-foreground"}>{a.hasSignature ? "Saved" : "Not yet"}</TableCell>
                  <TableCell>
                    {a.lastSignIn ? formatDateTime(a.lastSignIn) : <span className="text-muted-foreground">Never</span>}
                    {a.mustChangePassword && <span className="block text-muted-foreground">Still to choose a password</span>}
                  </TableCell>
                  <TableCell>
                    {a.id !== myId && (
                      <div className="flex justify-end gap-2">
                        <Button variant="outline" size="icon-sm" title="Set a new password" aria-label={`Set a new password for ${name}`} onClick={() => setOpen({ name: "password", admin: a })}><KeyRound aria-hidden /></Button>
                        <Button variant="outline" size="icon-sm" title="Edit" aria-label={`Edit ${name}`} onClick={() => setOpen({ name: "edit", admin: a })}><Pencil aria-hidden /></Button>
                        <Button variant="outline" size="icon-sm" title="Remove" aria-label={`Remove ${name}`} onClick={() => setOpen({ name: "remove", admin: a })}><Trash2 aria-hidden /></Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              );
            })}
          </TableBody>
        </Table>
      </div>

      {open?.name === "add" && (
        <FormDialog
          title="Add admin" submitLabel="Add admin" pending={pending} onClose={close}
          onSubmit={(v, form) => run(() => addAdmin({ full_name: v.full_name, email: v.email, role: v.role, companies: chosen(form), payroll: form.has("payroll"), password: v.password }), `${v.full_name} can sign in`, close)}
        >
          <Field label="Full name" name="full_name" required maxLength={120} />
          <Field label="Email" name="email" type="email" required maxLength={200} />
          <AccessFields companies={companies} />
          <Field label="First password" {...PASSWORD} />
        </FormDialog>
      )}
      {open?.name === "edit" && (
        <FormDialog
          title={`Edit ${open.admin.email}`} submitLabel="Save changes" pending={pending} onClose={close}
          onSubmit={(v, form) => run(() => updateAdmin(open.admin.id, { full_name: v.full_name, role: v.role, companies: chosen(form), payroll: form.has("payroll") }), "Changes saved", close)}
        >
          <Field label="Full name" name="full_name" required maxLength={120} defaultValue={open.admin.name} />
          <AccessFields companies={companies} current={open.admin} />
        </FormDialog>
      )}
      {open?.name === "password" && (
        <FormDialog
          title={`New password for ${open.admin.name || open.admin.email}`} submitLabel="Set password" pending={pending} onClose={close}
          description="Their old password stops working."
          onSubmit={(v) => run(() => resetAdminPassword(open.admin.id, v.password), "Password set", close)}
        >
          <Field label="New password" {...PASSWORD} />
        </FormDialog>
      )}
      {open?.name === "remove" && (
        <FormDialog
          title={`Remove ${open.admin.name || open.admin.email}?`} submitLabel="Remove admin" destructive pending={pending} onClose={close}
          description="They lose access at once, and their account is deleted. Everything they decided or signed keeps their name."
          onSubmit={() => run(() => removeAdmin(open.admin.id), "Admin removed", close)}
        />
      )}
    </>
  );
}

/** Each on its own line, since the names are long. */
function CompanyNames({ value, companies }: { value: "all" | string[]; companies: Company[] }) {
  if (value === "all") return "All companies";
  if (value.length === 0) return <span className="text-destructive">None, so they see nobody</span>;
  return companies.filter((c) => value.includes(c.id)).map((c) => <span key={c.id} className="block">{c.name}</span>);
}

const ALL = "all";

/** Submits "role", and either "all_companies" or one "companies" for each that is ticked. */
function AccessFields({ companies, current }: { companies: Company[]; current?: AdminAccount }) {
  const id = useId();
  const [role, setRole] = useState(current?.isSuper ? "super_admin" : "admin");
  // Someone who stops being a Super Admin needs a choice of their own.
  const [chosen, setChosen] = useState<string[]>(!current || current.isSuper ? [] : current.companies === "all" ? [ALL] : current.companies);
  const all = role === "super_admin" || chosen.includes(ALL);
  const options = companies.filter((c) => c.is_active || chosen.includes(c.id)).map((c) => ({ value: c.id, label: c.is_active ? c.name : `${c.name} (off)` }));
  // "All companies" and single companies replace each other.
  const choose = (next: string[]) => setChosen(next.at(-1) === ALL ? [ALL] : next.filter((v) => v !== ALL));
  return (
    <>
      <div className="space-y-1.5">
        <Label htmlFor={id}>Role</Label>
        <NativeSelect id={id} name="role" value={role} onChange={(e) => setRole(e.target.value)}>
          <option value="admin">Admin</option>
          <option value="super_admin">Super Admin: also manages admins and companies</option>
        </NativeSelect>
      </div>
      {role === "super_admin" ? (
        <p className="text-sm text-muted-foreground">A Super Admin always sees the workers of all companies, and pay.</p>
      ) : (
        <div className="space-y-1.5">
          <MultiSelect
            label="Companies" all="Choose companies" className="space-y-1.5 text-sm font-medium"
            options={[{ value: ALL, label: "All companies, also new ones" }, ...options]} value={chosen} onChange={choose}
          />
          {chosen.length > 1 && <div className="text-sm"><CompanyNames value={chosen} companies={companies} /></div>}
          <p className="text-xs text-muted-foreground">
            They see workers whose Work Permit company or payout company is ticked here. Only admins of all companies can change shared lists, such as packages and trades.
          </p>
        </div>
      )}
      {role !== "super_admin" && (
        <label className="flex items-start gap-2.5 text-sm">
          <input type="checkbox" name="payroll" defaultChecked={current?.payroll ?? false} className="mt-0.5 size-4 shrink-0 accent-primary" />
          <span><span className="font-medium">Payroll</span><span className="block text-xs text-muted-foreground">They see and set the pay of the workers they look after. With All companies they can also change the pay rules.</span></span>
        </label>
      )}
      {all ? <input type="hidden" name="all_companies" value="yes" /> : chosen.map((c) => <input key={c} type="hidden" name="companies" value={c} />)}
    </>
  );
}
