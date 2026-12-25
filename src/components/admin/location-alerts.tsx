"use client";

import { MapPin, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { markLocationSeen } from "@/app/admin/actions";
import { LocationDialog, type ShownLocation } from "@/components/admin/location-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { LocationAlert } from "@/lib/database.types";
import { formatDateTime } from "@/lib/dates";
import { formatDistance } from "@/lib/geo";

const REFRESH_MS = 60_000;

/** Clock-ins and clock-outs outside the site that no admin has marked seen. `alerts` is the newest of `total`. */
export function LocationAlerts({ alerts, total }: { alerts: LocationAlert[]; total: number }) {
  const router = useRouter();
  const { pending, run } = useAction();
  const [shown, setShown] = useState<ShownLocation | null>(null);
  // So that new alerts appear while the page is left open.
  useEffect(() => {
    const timer = setInterval(() => document.visibilityState === "visible" && router.refresh(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [router]);
  if (total === 0) return null;

  return (
    <Card role="region" aria-label="Location alerts" className="ring-2 ring-destructive">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-lg font-semibold">
            <TriangleAlert aria-hidden className="size-5 text-destructive" /> Clocked outside the site: {total}
          </CardTitle>
          <Button
            variant="outline"
            size="sm"
            disabled={pending}
            onClick={() => run(() => markLocationSeen({ upTo: alerts[0].at }), "All marked as seen")}
          >
            Mark all seen
          </Button>
        </div>
        <p className="text-muted-foreground">
          New alerts from every day and package. Marking one as seen removes it from here; the attendance record stays flagged.
        </p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {alerts.map((a) => (
            <li key={a.log_id + a.side} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="min-w-0">
                <Link
                  href={`/admin/attendance?from=${a.attendance_date}&to=${a.attendance_date}&q=${encodeURIComponent(a.worker_code)}`}
                  className="font-medium underline-offset-4 hover:underline"
                >
                  {a.worker_name} ({a.worker_code})
                </Link>
                <p className="text-muted-foreground">
                  Clock {a.side}, {formatDateTime(a.at)}. {a.package_name}, {a.sub_package_name}
                </p>
              </div>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  className="flex min-h-9 items-center gap-1 rounded-sm font-medium underline underline-offset-4 outline-none focus-visible:ring-3 focus-visible:ring-ring"
                  onClick={() =>
                    setShown({
                      title: `${a.worker_name}, clock ${a.side}`,
                      packageName: a.package_name,
                      fence: a,
                      points: [{ lat: a.lat, lng: a.lng, accuracy: a.accuracy_m, outside: true, label: `Clock ${a.side}` }],
                    })
                  }
                >
                  <MapPin aria-hidden className="size-4" />
                  {a.distance_m === null ? "Map" : `${formatDistance(a.distance_m)} away`}
                </button>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  aria-label={`Mark seen: ${a.worker_name}, clock ${a.side}`}
                  onClick={() => run(() => markLocationSeen({ logId: a.log_id, side: a.side }), "Marked as seen")}
                >
                  Mark seen
                </Button>
              </div>
            </li>
          ))}
        </ul>
        {total > alerts.length && <p className="pt-3 text-muted-foreground">Showing the newest {alerts.length} of {total}.</p>}
      </CardContent>
      {shown && <LocationDialog location={shown} onClose={() => setShown(null)} />}
    </Card>
  );
}
