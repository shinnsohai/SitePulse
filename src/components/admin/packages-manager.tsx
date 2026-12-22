"use client";

import { LocateFixed, MapPin, Pencil, Plus, Trash2 } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { deletePackage, savePackage, saveSubPackage, setPackageActive } from "@/app/admin/actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Switch } from "@/components/ui/switch";
import type { Package, SubPackage } from "@/lib/database.types";
import { mapsUrl } from "@/lib/geo";
import { getPosition } from "@/lib/geo-client";

type DialogState =
  | { name: "package"; pkg: Package | null }
  | { name: "sub"; pkg: Package; sub: SubPackage | null }
  | { name: "delete"; table: "packages" | "sub_packages"; id: string; label: string }
  | null;

export function PackagesManager({ packages, subPackages }: { packages: Package[]; subPackages: SubPackage[] }) {
  const { pending, run } = useAction();
  const [open, setOpen] = useState<DialogState>(null);
  const close = () => setOpen(null);

  const controls = (table: "packages" | "sub_packages", row: Package | SubPackage, onEdit: () => void) => (
    <div className="flex items-center gap-2">
      <Switch
        aria-label={`${row.name} is active`}
        className="mr-2"
        checked={row.is_active}
        disabled={pending}
        onCheckedChange={(active) =>
          run(() => setPackageActive(table, row.id, active), `${row.name} is ${active ? "on" : "off"}`)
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

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Packages</h1>
        <Button onClick={() => setOpen({ name: "package", pkg: null })}>
          <Plus aria-hidden /> Add package
        </Button>
      </div>
      {packages.length === 0 && (
        <p className="py-16 text-center text-muted-foreground">No packages yet. Add one so workers can clock in.</p>
      )}
      <div className="grid items-start gap-4 lg:grid-cols-2">
        {packages.map((pkg) => (
          <Card key={pkg.id}>
            <CardContent className="space-y-4">
              <div className="flex items-start justify-between gap-3">
                <div className={pkg.is_active ? "min-w-0" : "min-w-0 text-muted-foreground"}>
                  <h2 className="font-heading text-xl font-semibold">{pkg.name}</h2>
                  <p>{pkg.code}</p>
                </div>
                {controls("packages", pkg, () => setOpen({ name: "package", pkg }))}
              </div>
              <p className="flex items-center gap-1.5">
                <MapPin aria-hidden className="size-4 shrink-0" />
                {pkg.site_lat !== null && pkg.site_lng !== null ? (
                  <span>
                    <a
                      className="underline underline-offset-4"
                      href={mapsUrl(pkg.site_lat, pkg.site_lng)}
                      target="_blank"
                      rel="noreferrer"
                    >
                      {pkg.site_lat}, {pkg.site_lng}
                    </a>
                    , within {pkg.geofence_radius_m} m
                  </span>
                ) : (
                  "No location set, so workers can clock in from anywhere"
                )}
              </p>
              <ul className="divide-y border-y">
                {subPackages
                  .filter((s) => s.package_id === pkg.id)
                  .map((sub) => (
                    <li key={sub.id} className="flex items-center justify-between gap-3 py-2">
                      <div className={sub.is_active ? "min-w-0" : "min-w-0 text-muted-foreground"}>
                        <p className="font-medium">{sub.name}</p>
                        <p className="font-mono text-muted-foreground">{sub.code}</p>
                      </div>
                      {controls("sub_packages", sub, () => setOpen({ name: "sub", pkg, sub }))}
                    </li>
                  ))}
              </ul>
              <Button variant="outline" onClick={() => setOpen({ name: "sub", pkg, sub: null })}>
                <Plus aria-hidden /> Add sub-package
              </Button>
            </CardContent>
          </Card>
        ))}
      </div>

      {open?.name === "package" && (
        <PackageDialog
          pkg={open.pkg}
          pending={pending}
          onClose={close}
          onSubmit={(values) => run(() => savePackage(open.pkg?.id ?? null, values), "Package saved", close)}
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
          onSubmit={() => run(() => deletePackage(open.table, open.id), `${open.label} deleted`, close)}
        />
      )}
    </>
  );
}

type PackageValues = Parameters<typeof savePackage>[1];

function PackageDialog(p: {
  pkg: Package | null;
  pending: boolean;
  onClose: () => void;
  onSubmit: (values: PackageValues) => void;
}) {
  const [lat, setLat] = useState(p.pkg?.site_lat?.toString() ?? "");
  const [lng, setLng] = useState(p.pkg?.site_lng?.toString() ?? "");
  const [locating, setLocating] = useState(false);

  async function locate() {
    setLocating(true);
    try {
      const here = await getPosition();
      setLat(here.lat.toFixed(6));
      setLng(here.lng.toFixed(6));
    } catch (e) {
      toast.error(e instanceof Error ? e.message : "Could not find your location.");
    } finally {
      setLocating(false);
    }
  }

  return (
    <FormDialog
      title={p.pkg ? `Edit ${p.pkg.name}` : "Add package"}
      submitLabel="Save"
      pending={p.pending}
      onClose={p.onClose}
      onSubmit={(v) =>
        p.onSubmit({
          code: v.code,
          name: v.name,
          site_lat: v.site_lat,
          site_lng: v.site_lng,
          geofence_radius_m: v.geofence_radius_m,
        })
      }
    >
      <Field label="Name" name="name" required maxLength={120} defaultValue={p.pkg?.name} />
      <Field label="Code" name="code" required maxLength={40} defaultValue={p.pkg?.code} hint="Short code used in charts and exports" />
      <div className="grid grid-cols-2 gap-3">
        <Field label="Latitude" name="site_lat" inputMode="text" value={lat} onChange={(e) => setLat(e.target.value)} />
        <Field label="Longitude" name="site_lng" inputMode="text" value={lng} onChange={(e) => setLng(e.target.value)} />
      </div>
      <p className="-mt-2 text-xs text-muted-foreground">Leave both empty to allow clock-in from anywhere.</p>
      <Button type="button" variant="outline" disabled={locating} onClick={() => void locate()}>
        <LocateFixed aria-hidden /> {locating ? "Finding location…" : "Use my current location"}
      </Button>
      <Field
        label="Allowed distance (metres)"
        name="geofence_radius_m"
        type="number"
        min={10}
        max={50000}
        required
        defaultValue={p.pkg?.geofence_radius_m ?? 500}
      />
    </FormDialog>
  );
}
