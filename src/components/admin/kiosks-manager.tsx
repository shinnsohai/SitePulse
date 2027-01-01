"use client";

import { KeyRound, LogOut, Pencil, Plus, Power, Trash2 } from "lucide-react";
import { useState } from "react";
import { addKiosk, deleteKiosk, setKioskActive, setKioskPassword, signOutKioskPhone, updateKiosk } from "@/app/admin/kiosk-actions";
import { BAD, GOOD } from "@/components/admin/badge-tones";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { MultiSelect } from "@/components/admin/multi-select";
import { useAction } from "@/components/admin/use-action";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from "@/components/ui/table";
import type { KioskPhone, Package } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import { shortDeviceId } from "@/lib/device-info";
import { NO_SITE } from "@/lib/work-scope";

export type KioskAccount = {
  id: string;
  code: string;
  name: string;
  isActive: boolean;
  /** Five wrong passwords, for 15 minutes. */
  isLocked: boolean;
  packages: string[];
  phones: Omit<KioskPhone, "session_id">[];
};
type ListedPackage = Pick<Package, "id" | "name" | "site" | "is_active">;
type DialogState = { name: "add" } | { name: "edit" | "password" | "off" | "delete"; kiosk: KioskAccount } | { name: "phone"; phone: KioskAccount["phones"][number] } | null;

const PASSWORD = { name: "password", type: "text", required: true, minLength: 8, maxLength: 72, hint: "At least 8 characters. Write it down: it cannot be shown again." } as const;
const packageName = (p: ListedPackage) => `${p.site ?? NO_SITE} > ${p.name}${p.is_active ? "" : " (off)"}`;

export function KiosksManager({ kiosks, packages }: { kiosks: KioskAccount[]; packages: ListedPackage[] }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);
  const input = (v: Record<string, string>, form: FormData) => ({ code: v.code, name: v.name, packages: form.getAll("packages").map(String) });
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Kiosks</h1>
        <Button onClick={() => setOpen({ name: "add" })}><Plus aria-hidden /> Add kiosk</Button>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        A kiosk is a shared phone or tablet where workers clock in and out without signing in. On the phone, open this website&apos;s address followed by <strong className="font-semibold text-foreground">/kiosk</strong> and sign in with the Kiosk ID and password. One kiosk can run on several phones.
      </p>
      <div className="overflow-hidden rounded-xl border bg-card">
        <Table>
          <TableHeader>
            <TableRow>
              <TableHead>Kiosk</TableHead>
              <TableHead>Packages</TableHead>
              <TableHead>Phones signed in</TableHead>
              <TableHead>Status</TableHead>
              <TableHead><span className="sr-only">Actions</span></TableHead>
            </TableRow>
          </TableHeader>
          <TableBody>
            {kiosks.length === 0 && (
              <TableRow><TableCell colSpan={5} className="h-40 text-center text-base text-muted-foreground">No kiosks yet.</TableCell></TableRow>
            )}
            {kiosks.map((k) => (
              <TableRow key={k.id}>
                <TableCell>
                  <span className="font-medium">{k.name}</span>
                  <span className="block font-mono text-muted-foreground">{k.code}</span>
                </TableCell>
                <TableCell className="max-w-72 whitespace-normal">
                  {packages.filter((p) => k.packages.includes(p.id)).map((p) => <span key={p.id} className="block">{packageName(p)}</span>)}
                  {k.packages.length === 0 && <span className="text-destructive">None, so nobody can clock in</span>}
                </TableCell>
                <TableCell>
                  {k.phones.length === 0 && <span className="text-muted-foreground">None</span>}
                  <ul className="space-y-2">
                    {k.phones.map((p) => (
                      <li key={p.device_id} className="flex items-center gap-2">
                        <span>
                          {p.label} <span className="text-muted-foreground">({shortDeviceId(p.device_id)})</span>
                          <span className="block text-muted-foreground">Last used {formatDateTime(p.last_used_at)}</span>
                        </span>
                        <Button variant="outline" size="icon-sm" title="Sign out this phone" aria-label={`Sign out ${p.label}`} onClick={() => setOpen({ name: "phone", phone: p })}><LogOut aria-hidden /></Button>
                      </li>
                    ))}
                  </ul>
                </TableCell>
                <TableCell>
                  <Badge variant="outline" className={k.isActive ? GOOD : undefined}>{k.isActive ? "On" : "Off"}</Badge>
                  {k.isActive && k.isLocked && <p className="mt-1"><Badge variant="outline" className={BAD}>Locked: wrong passwords</Badge></p>}
                </TableCell>
                <TableCell>
                  <div className="flex justify-end gap-2">
                    <Button
                      variant="outline" size="icon-sm" title={k.isActive ? "Switch off" : "Switch on"} aria-label={`Switch ${k.isActive ? "off" : "on"} ${k.name}`} disabled={pending}
                      onClick={() => (k.isActive ? setOpen({ name: "off", kiosk: k }) : run(() => setKioskActive(k.id, true), `${k.name} is on`))}
                    ><Power aria-hidden /></Button>
                    <Button variant="outline" size="icon-sm" title="Set a new password" aria-label={`Set a new password for ${k.name}`} onClick={() => setOpen({ name: "password", kiosk: k })}><KeyRound aria-hidden /></Button>
                    <Button variant="outline" size="icon-sm" title="Edit" aria-label={`Edit ${k.name}`} onClick={() => setOpen({ name: "edit", kiosk: k })}><Pencil aria-hidden /></Button>
                    <Button variant="outline" size="icon-sm" title="Delete" aria-label={`Delete ${k.name}`} onClick={() => setOpen({ name: "delete", kiosk: k })}><Trash2 aria-hidden /></Button>
                  </div>
                </TableCell>
              </TableRow>
            ))}
          </TableBody>
        </Table>
      </div>

      {open?.name === "add" && (
        <FormDialog
          title="Add kiosk" submitLabel="Add kiosk" pending={pending} onClose={close}
          onSubmit={(v, form) => run(() => addKiosk({ ...input(v, form), password: v.password }), `${v.name} can sign in`, close)}
        >
          <KioskFields packages={packages} />
          <Field label="Password" {...PASSWORD} />
        </FormDialog>
      )}
      {open?.name === "edit" && (
        <FormDialog
          title={`Edit ${open.kiosk.name}`} submitLabel="Save changes" pending={pending} onClose={close}
          onSubmit={(v, form) => run(() => updateKiosk(open.kiosk.id, input(v, form)), "Changes saved", close)}
        >
          <KioskFields packages={packages} current={open.kiosk} />
        </FormDialog>
      )}
      {open?.name === "password" && (
        <FormDialog
          title={`New password for ${open.kiosk.name}`} submitLabel="Set password" pending={pending} onClose={close}
          description="The old password stops working, and every phone of this kiosk is signed out."
          onSubmit={(v) => run(() => setKioskPassword(open.kiosk.id, v.password), "Password set", close)}
        >
          <Field label="New password" {...PASSWORD} />
        </FormDialog>
      )}
      {open?.name === "off" && (
        <FormDialog
          title={`Switch off ${open.kiosk.name}?`} submitLabel="Switch off" destructive pending={pending} onClose={close}
          description="Its phones are signed out, and nobody can clock in there until you switch it on and sign in again."
          onSubmit={() => run(() => setKioskActive(open.kiosk.id, false), `${open.kiosk.name} is off`, close)}
        />
      )}
      {open?.name === "delete" && (
        <FormDialog
          title={`Delete ${open.kiosk.name}?`} submitLabel="Delete kiosk" destructive pending={pending} onClose={close}
          description="Its phones are signed out. Attendance records made on it stay, with its name."
          onSubmit={() => run(() => deleteKiosk(open.kiosk.id), "Kiosk deleted", close)}
        />
      )}
      {open?.name === "phone" && (
        <FormDialog
          title={`Sign out ${open.phone.label}?`} submitLabel="Sign out" destructive pending={pending} onClose={close}
          description="Nobody can clock in on this phone until someone signs in with the Kiosk ID and password again. If the phone is lost, set a new password as well."
          onSubmit={() => run(() => signOutKioskPhone(open.phone.device_id), "Phone signed out", close)}
        />
      )}
    </>
  );
}

/** Submits "name", "code" and one "packages" for each that is ticked. */
function KioskFields({ packages, current }: { packages: ListedPackage[]; current?: KioskAccount }) {
  const [chosen, setChosen] = useState<string[]>(current?.packages ?? []);
  const options = packages.filter((p) => p.is_active || chosen.includes(p.id)).map((p) => ({ value: p.id, label: packageName(p) }));
  return (
    <>
      <Field label="Name" name="name" required maxLength={80} defaultValue={current?.name} hint="Where it stands, such as Main gate. Records made on it show this name." />
      <Field label="Kiosk ID" name="code" required minLength={3} maxLength={30} defaultValue={current?.code} className="uppercase" hint="Letters and numbers without spaces, such as GATE-1. It is typed to sign in." />
      <div className="space-y-1.5">
        <MultiSelect label="Packages" all="Choose packages" className="space-y-1.5 text-sm font-medium" options={options} value={chosen} onChange={setChosen} />
        <p className="text-xs text-muted-foreground">Workers can clock into these only. Each keeps the circle set on the Packages page.</p>
      </div>
      {chosen.map((id) => <input key={id} type="hidden" name="packages" value={id} />)}
    </>
  );
}
