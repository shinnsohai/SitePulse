"use client";

import { LocateFixed, X } from "lucide-react";
import dynamic from "next/dynamic";
import { useId, useState } from "react";
import { toast } from "sonner";
import type { savePackage } from "@/app/admin/actions";
import { Field, FormDialog } from "@/components/admin/form-dialog";
import { NativeSelect } from "@/components/admin/native-select";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import type { ListItem, Package, PackageTimes } from "@/lib/database.types";
import { type LatLng, parseCoordinates } from "@/lib/geo";
import { getPosition } from "@/lib/geo-client";

const GeofenceEditor = dynamic(() => import("@/components/admin/leaflet-map").then((m) => m.GeofenceEditor), {
  ssr: false,
  loading: () => <div className="h-80 rounded-lg border bg-muted" />,
});

export type PackageValues = Parameters<typeof savePackage>[1];
type Hours = Parameters<typeof savePackage>[2];
const USUAL = { day_start: "08:00", day_end: "20:00", night_start: "20:00", night_end: "08:00" };
const SHIFT_TIMES = [["day_start", "Day starts"], ["day_end", "Day ends"], ["night_start", "Night starts"], ["night_end", "Night ends"]] as const;
const NEW_SITE = "\0new";
const written = (p: LatLng | null) => (p ? `${p.lat}, ${p.lng}` : "");

export function PackageDialog(p: {
  pkg: Package | null;
  sites: ListItem[];
  /** The site chosen when the dialog was opened from that site. */
  site: string | null;
  /** The latest hours. */
  times: PackageTimes | null;
  today: string;
  pending: boolean;
  onClose: () => void;
  onSubmit: (values: PackageValues, newSite: string | null, hours: Hours) => void;
}) {
  const siteId = useId();
  const current = p.pkg?.site ?? p.site ?? "";
  const [site, setSite] = useState(current);
  const saved = p.pkg && p.pkg.site_lat !== null && p.pkg.site_lng !== null ? { lat: p.pkg.site_lat, lng: p.pkg.site_lng } : null;
  const [centre, setCentre] = useState<LatLng | null>(saved);
  const [typed, setTyped] = useState(written(saved));
  const [radius, setRadius] = useState(String(p.pkg?.geofence_radius_m ?? 500));
  const [locating, setLocating] = useState(false);
  const was = Object.fromEntries(SHIFT_TIMES.map(([key]) => [key, (p.times?.[key] ?? USUAL[key]).slice(0, 5)])) as typeof USUAL;
  const [hours, setHours] = useState(was);
  const changed = SHIFT_TIMES.some(([key]) => hours[key] !== was[key]);
  const badCoordinates = typed.trim() !== "" && !parseCoordinates(typed);
  const metres = Number(radius);

  const place = (next: LatLng | null) => {
    setCentre(next);
    setTyped(written(next));
  };

  async function locate() {
    setLocating(true);
    try {
      const here = await getPosition();
      place({ lat: Number(here.lat.toFixed(6)), lng: Number(here.lng.toFixed(6)) });
      if (here.accuracy && here.accuracy > 100) {
        toast.warning(`This device is only exact to ${here.accuracy} m. Drag the pin to the right place.`);
      }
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
      wide
      pending={p.pending}
      disabled={badCoordinates || locating}
      onClose={p.onClose}
      onSubmit={(v) =>
        p.onSubmit(
          {
            code: v.code,
            name: v.name,
            site: site === NEW_SITE ? v.new_site : site,
            site_lat: centre ? String(centre.lat) : "",
            site_lng: centre ? String(centre.lng) : "",
            geofence_radius_m: radius,
          },
          site === NEW_SITE ? v.new_site : null,
          // A new package has no days yet, so its hours count for all of them.
          changed ? { ...hours, from: p.pkg ? v.hours_from : "2000-01-01" } : null,
        )
      }
    >
      <div className="grid items-start gap-4 sm:grid-cols-2">
        <Field label="Name" name="name" required maxLength={120} defaultValue={p.pkg?.name} />
        <Field label="Code" name="code" required maxLength={40} defaultValue={p.pkg?.code} hint="Short code used in charts and exports" />
        <div className="space-y-1.5">
          <Label htmlFor={siteId}>Site</Label>
          <NativeSelect id={siteId} required value={site} onChange={(e) => setSite(e.target.value)}>
            <option value="">Choose site</option>
            {p.sites
              .filter((s) => s.is_active || s.name === current)
              .map((s) => (
                <option key={s.id}>{s.name}</option>
              ))}
            <option value={NEW_SITE}>+ Add new site</option>
          </NativeSelect>
        </div>
        {site === NEW_SITE && <Field label="New site" name="new_site" required maxLength={80} autoFocus />}
      </div>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">Working hours</legend>
        <p className="text-sm text-muted-foreground">Timecards count from the start time, and up to the real clock-out.</p>
        <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
          {SHIFT_TIMES.map(([key, label]) => (
            <Field key={key} label={label} type="time" required value={hours[key]} onChange={(e) => setHours({ ...hours, [key]: e.target.value })} />
          ))}
        </div>
        {changed && p.pkg && (
          <Field
            label="Count the new hours from" name="hours_from" type="date" required min="2000-01-02" defaultValue={p.today}
            hint="Days before this keep the hours they had. Signed days that change are asked again. Approved months stay."
          />
        )}
      </fieldset>
      <fieldset className="space-y-3">
        <legend className="mb-1 text-sm font-medium">Where workers may clock in and out</legend>
        <p className="text-sm text-muted-foreground">
          {centre
            ? "Drag the black pin to move the circle. Drag the white dot to change the distance."
            : "Tap the map to place the circle. Without one, workers can clock in from anywhere."}
        </p>
        <GeofenceEditor centre={centre} radius={metres >= 10 ? metres : 10} onCentre={place} onRadius={(m) => setRadius(String(m))} />
        <div className="grid items-start gap-4 sm:grid-cols-2">
          <Field
            label="Coordinates"
            value={typed}
            placeholder="1.4491, 103.7950"
            aria-invalid={badCoordinates}
            hint={badCoordinates ? "Write latitude, then longitude, such as 1.4491, 103.7950" : "You can paste these from another map"}
            onChange={(e) => {
              setTyped(e.target.value);
              const point = parseCoordinates(e.target.value);
              if (point || e.target.value.trim() === "") setCentre(point);
            }}
          />
          <Field
            label="Allowed distance (metres)"
            type="number"
            min={10}
            max={50000}
            required
            value={radius}
            onChange={(e) => setRadius(e.target.value)}
          />
        </div>
        <div className="flex flex-wrap gap-2">
          <Button type="button" variant="outline" disabled={locating} onClick={() => void locate()}>
            <LocateFixed aria-hidden /> {locating ? "Finding location…" : "Use my current location"}
          </Button>
          {centre && (
            <Button type="button" variant="outline" onClick={() => place(null)}>
              <X aria-hidden /> Remove circle
            </Button>
          )}
        </div>
      </fieldset>
    </FormDialog>
  );
}
