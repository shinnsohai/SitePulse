"use client";

import { KeyRound, Pencil, Plus, Trash2 } from "lucide-react";
import { useId, useState } from "react";
import { addAdmin, removeAdmin, resetAdminPassword, updateAdmin } from "@/app/admin/account-actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import { formatDateTime } from "@/lib/dates";

export type AdminAccount = {
  id: string;
  name: string;
  email: string;
  isSuper: boolean;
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

export function AdminsManager({ admins, myId }: { admins: AdminAccount[]; myId: string }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Admins</h1>
        <Button onClick={() => setOpen({ name: "add" })}><Plus aria-hidden /> Add admin</Button>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        Admins run attendance, workers and timecards. A Super Admin can also manage admins and companies. Only Super Admins see this page.
      </p>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Name</TableHead>
              <TableHead>Role</TableHead>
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
                  <TableCell><Badge variant={a.isSuper ? "default" : "outline"}>{a.isSuper ? "Super Admin" : "Admin"}</Badge></TableCell>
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
          onSubmit={(v) => run(() => addAdmin({ full_name: v.full_name, email: v.email, role: v.role, password: v.password }), `${v.full_name} can sign in`, close)}
        >
          <Field label="Full name" name="full_name" required maxLength={120} />
          <Field label="Email" name="email" type="email" required maxLength={200} />
          <RoleField />
          <Field label="First password" {...PASSWORD} />
        </FormDialog>
      )}
      {open?.name === "edit" && (
        <FormDialog
          title={`Edit ${open.admin.email}`} submitLabel="Save changes" pending={pending} onClose={close}
          onSubmit={(v) => run(() => updateAdmin(open.admin.id, { full_name: v.full_name, role: v.role }), "Changes saved", close)}
        >
          <Field label="Full name" name="full_name" required maxLength={120} defaultValue={open.admin.name} />
          <RoleField current={open.admin.isSuper ? "super_admin" : "admin"} />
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

function RoleField({ current = "admin" }: { current?: string }) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>Role</Label>
      <NativeSelect id={id} name="role" defaultValue={current}>
        <option value="admin">Admin</option>
        <option value="super_admin">Super Admin: also manages admins and companies</option>
      </NativeSelect>
    </div>
  );
}
