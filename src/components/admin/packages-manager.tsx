"use client";

import { Building2, ChevronDown, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { deleteItem, saveListItem, savePackage, saveSubPackage, setItemActive } from "@/app/admin/actions";
import { SharedListNote, useAccess } from "@/components/admin/access";
import { ExpandAll } from "@/components/admin/expand-all";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { PackageDialog } from "@/components/admin/package-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { ListItem, Package, PackageTimes, SubPackage } from "@/lib/database.types";
import { cn } from "@/lib/utils";
import { NO_SITE, workTree } from "@/lib/work-scope";

type DialogState =
  | { name: "package"; pkg: Package | null; site: string | null }
  | { name: "sub"; pkg: Package; sub: SubPackage | null }
  | { name: "delete"; table: "packages" | "sub_packages"; id: string; label: string }
  | null;

type Props = {
  packages: Package[];
  subPackages: SubPackage[];
  sites: ListItem[];
  /** The newest first. */
  times: PackageTimes[];
  today: string;
};

export function PackagesManager({ packages, subPackages, sites, times, today }: Props) {
  const { pending, run } = useAction();
  const canEdit = useAccess().allCompanies;
  const [open, setOpen] = useState<DialogState>(null);
  /** IDs of the packages whose location and sub-packages are hidden. */
  const [closed, setClosed] = useState<string[]>([]);
  const close = () => setOpen(null);

  const controls = (table: "packages" | "sub_packages", row: Package | SubPackage, onEdit: () => void) => canEdit && (
    <div className="flex items-center gap-2">
      <Switch
        aria-label={`${row.name} is active`}
        className="mr-2"
        checked={row.is_active}
        disabled={pending}
        onCheckedChange={(active) =>
          run(() => setItemActive(table, row.id, active), `${row.name} is ${active ? "on" : "off"}`)
        }
      />
      <Button variant="outline" size="icon" aria-label={`Edit ${row.name}`} onClick={onEdit}>
        <Pencil aria-hidden />
      </Button>
      <Button
        variant="outline"
        size="icon"
        aria-label={`Delete ${row.name}`}
        onClick={() => setOpen({ name: "delete", table, id: row.id, label: row.name })}
      >
        <Trash2 aria-hidden />
      </Button>
    </div>
  );

  const card = ({ subPackages: areas, ...pkg }: Package & { subPackages: SubPackage[] }) => (
    <Card key={pkg.id}>
      <CardContent className="space-y-4">
        <div className="flex items-start justify-between gap-3">
          <div className={pkg.is_active ? "min-w-0" : "min-w-0 text-muted-foreground"}>
            <h3 className="font-heading text-xl font-semibold">
              <button
                type="button"
                aria-expanded={!closed.includes(pkg.id)}
                className="flex items-start gap-2 rounded text-left outline-none focus-visible:ring-3 focus-visible:ring-ring"
                onClick={() => setClosed(closed.includes(pkg.id) ? closed.filter((id) => id !== pkg.id) : [...closed, pkg.id])}
              >
                <ChevronDown aria-hidden className={cn("mt-1.5 size-4 shrink-0 transition-transform", closed.includes(pkg.id) && "-rotate-90")} />
                {pkg.name}
              </button>
            </h3>
            <p className="pl-6">
              {pkg.code}
              {closed.includes(pkg.id) && <span className="text-muted-foreground">, {areas.length} {areas.length === 1 ? "sub-package" : "sub-packages"}</span>}
            </p>
          </div>
          {controls("packages", pkg, () => setOpen({ name: "package", pkg, site: null }))}
        </div>
        {!closed.includes(pkg.id) && (<>
        <p className="flex items-center gap-1.5">
          <MapPin aria-hidden className="size-4 shrink-0" />
          {pkg.site_lat !== null && pkg.site_lng !== null ? !canEdit ? `Within ${pkg.geofence_radius_m} m of ${pkg.site_lat}, ${pkg.site_lng}` : (
            <button
              type="button"
              className="rounded text-left underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
              onClick={() => setOpen({ name: "package", pkg, site: null })}
            >
              Within {pkg.geofence_radius_m} m of {pkg.site_lat}, {pkg.site_lng}
            </button>
          ) : (
            "No location set, so workers can clock in from anywhere"
          )}
        </p>
        {!canEdit && <Hours times={times.find((t) => t.package_id === pkg.id && t.from_date <= today)} />}
        <ul className="divide-y border-y">
          {areas.map((sub) => (
            <li key={sub.id} className="flex items-center justify-between gap-3 py-2">
              <div className={sub.is_active ? "min-w-0" : "min-w-0 text-muted-foreground"}>
                <p className="font-medium">{sub.name}</p>
                <p className="font-mono text-muted-foreground">{sub.code}</p>
              </div>
              {controls("sub_packages", sub, () => setOpen({ name: "sub", pkg, sub }))}
            </li>
          ))}
        </ul>
        {canEdit && (
          <Button variant="outline" onClick={() => setOpen({ name: "sub", pkg, sub: null })}>
            <Plus aria-hidden /> Add sub-package
          </Button>
        )}
        </>)}
      </CardContent>
    </Card>
  );

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Packages</h1>
        {canEdit && (
          <Button onClick={() => setOpen({ name: "package", pkg: null, site: null })}>
            <Plus aria-hidden /> Add package
          </Button>
        )}
      </div>
      <SharedListNote />
      <ExpandAll keys={packages.map((p) => p.id)} closed={closed} onChange={setClosed} />
      {packages.length === 0 && (
        <p className="py-16 text-center text-muted-foreground">No packages yet. Add one so workers can clock in.</p>
      )}
      {workTree(packages, subPackages).map(({ site, packages: held }) => (
        <section key={site ?? ""} aria-label={site ?? NO_SITE} className="space-y-3">
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
            <h2 className="flex items-center gap-2 font-heading text-2xl font-semibold">
              <Building2 aria-hidden className="size-5" /> {site ?? NO_SITE}
            </h2>
            {!canEdit ? null : site === null ? (
              <p className="text-muted-foreground">Edit each package to choose its site. Workers can still use them.</p>
            ) : (
              <Button variant="outline" size="sm" onClick={() => setOpen({ name: "package", pkg: null, site })}>
                <Plus aria-hidden /> Add package here
              </Button>
            )}
          </div>
          <div className="grid items-start gap-4 lg:grid-cols-2">{held.map(card)}</div>
        </section>
      ))}

      {open?.name === "package" && (
        <PackageDialog
          pkg={open.pkg}
          times={times.find((t) => t.package_id === open.pkg?.id) ?? null}
          today={today}
          site={open.site}
          sites={sites}
          pending={pending}
          onClose={close}
          onSubmit={(values, newSite, hours) =>
            run(
              async () => {
                const added = newSite === null ? null : await saveListItem("sites", null, newSite);
                return added && !added.ok ? added : savePackage(open.pkg?.id ?? null, values, hours);
              },
              "Package saved",
              close,
            )
          }
        />
      )}
      {open?.name === "sub" && (
        <FormDialog
          title={open.sub ? `Edit ${open.sub.name}` : `Add sub-package to ${open.pkg.name}`}
          submitLabel="Save"
          pending={pending}
          onClose={close}
          onSubmit={(v) =>
            run(
              () => saveSubPackage(open.sub?.id ?? null, open.pkg.id, { code: v.code, name: v.name }),
              "Sub-package saved",
              close,
            )
          }
        >
          <Field label="Name" name="name" required maxLength={120} defaultValue={open.sub?.name} hint="Zone or level, such as FAB B1" />
          <Field label="Code" name="code" required maxLength={40} defaultValue={open.sub?.code} />
        </FormDialog>
      )}
      {open?.name === "delete" && (
        <FormDialog
          title={`Delete ${open.label}?`}
          description={
            open.table === "packages"
              ? "Its sub-packages will be deleted too. This cannot be undone."
              : "This cannot be undone."
          }
          submitLabel="Delete"
          destructive
          pending={pending}
          onClose={close}
          onSubmit={() => run(() => deleteItem(open.table, open.id), `${open.label} deleted`, close)}
        />
      )}
    </>
  );
}

/** The form shows these to those who can change them. */
function Hours({ times }: { times?: PackageTimes }) {
  if (!times) return null;
  const [day, dayEnd, night, nightEnd] = [times.day_start, times.day_end, times.night_start, times.night_end].map((t) => t.slice(0, 5));
  return <p>Day shift {day} to {dayEnd}, night shift {night} to {nightEnd}</p>;
}
