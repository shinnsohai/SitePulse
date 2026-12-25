"use client";

import { ExternalLink } from "lucide-react";
import dynamic from "next/dynamic";
import type { ClockPoint } from "@/components/admin/leaflet-map";
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import type { Package } from "@/lib/database.types";
import { mapsUrl } from "@/lib/geo";

const LocationMap = dynamic(() => import("@/components/admin/leaflet-map").then((m) => m.LocationMap), {
  ssr: false,
  loading: () => <div className="h-96 rounded-lg border bg-muted" />,
});

export type ShownLocation = {
  title: string;
  packageName: string;
  fence: Pick<Package, "site_lat" | "site_lng" | "geofence_radius_m">;
  points: ClockPoint[];
};

export function LocationDialog({ location: l, onClose }: { location: ShownLocation; onClose: () => void }) {
  const { site_lat, site_lng, geofence_radius_m } = l.fence;
  const centre = site_lat !== null && site_lng !== null ? { lat: site_lat, lng: site_lng } : null;
  const rough = l.points.some((p) => p.accuracy !== null);
  return (
    <Dialog open onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-3xl">
        <DialogHeader>
          <DialogTitle className="text-xl font-semibold">{l.title}</DialogTitle>
          <DialogDescription>
            {centre
              ? `The green circle is where ${l.packageName} allows now: within ${geofence_radius_m} m.`
              : `${l.packageName} has no location set.`}
            {rough && " A dashed circle shows how exact the phone's GPS was."}
          </DialogDescription>
        </DialogHeader>
        <LocationMap centre={centre} radius={geofence_radius_m} points={l.points} />
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm">
          {l.points.map((p) => (
            <li key={p.label}>
              <a href={mapsUrl(p.lat, p.lng)} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline underline-offset-4">
                {p.label} in Google Maps <ExternalLink aria-hidden className="size-3.5" />
              </a>
              {p.accuracy !== null && ` (exact to ${Math.round(p.accuracy)} m)`}
            </li>
          ))}
        </ul>
      </DialogContent>
    </Dialog>
  );
}
