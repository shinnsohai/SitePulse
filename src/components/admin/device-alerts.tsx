"use client";

import { Smartphone, TriangleAlert } from "lucide-react";
import Link from "next/link";
import { markDeviceSeen } from "@/app/admin/actions";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import type { DeviceAlertRow } from "@/lib/database.types";
import { formatDateTime, sgDate } from "@/lib/dates";
import { shortDeviceId } from "@/lib/device-info";

/** Phones shared by two workers, then phones that are new for a worker. `alerts` is the first of `total`. */
export function DeviceAlerts({ alerts, total }: { alerts: DeviceAlertRow[]; total: number }) {
  const { pending, run } = useAction();
  if (total === 0) return null;
  const shared = alerts.some((a) => a.kind === "shared");
  // The list is not in time order, so this covers exactly what is shown and anything older.
  const newest = alerts.reduce((last, a) => (a.at > last ? a.at : last), alerts[0].at);

  return (
    <Card role="region" aria-label="Phone alerts" className={shared ? "ring-2 ring-destructive" : undefined}>
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CardTitle className="flex items-center gap-2 text-lg font-semibold">
            <Smartphone aria-hidden className="size-5" /> Phones to check: {total}
          </CardTitle>
          <Button variant="outline" size="sm" disabled={pending} onClick={() => run(() => markDeviceSeen({ upTo: newest }), "All marked OK")}>
            Mark all OK
          </Button>
        </div>
        <p className="text-muted-foreground">
          A shared phone may mean that someone clocked for a workmate, so compare the photos. A new phone may only mean that they
          changed phones or cleared their browser.
        </p>
      </CardHeader>
      <CardContent>
        <ul className="max-h-80 divide-y overflow-y-auto">
          {alerts.map((a) => {
            const day = sgDate(new Date(a.at));
            const records = (code: string) => `/admin/attendance?from=${day}&to=${day}&q=${encodeURIComponent(code)}`;
            return (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
                <div className="min-w-0">
                  <p className="flex flex-wrap items-center gap-x-1.5">
                    {a.kind === "shared" && <TriangleAlert aria-hidden className="size-4 text-destructive" />}
                    <Link href={records(a.worker_code)} className="font-medium underline-offset-4 hover:underline">
                      {a.worker_name} ({a.worker_code})
                    </Link>
                    {a.kind === "shared" ? (
                      <>
                        used the same phone as{" "}
                        {a.other_worker_code ? (
                          <Link href={records(a.other_worker_code)} className="font-medium underline-offset-4 hover:underline">
                            {a.other_worker_name} ({a.other_worker_code})
                          </Link>
                        ) : (
                          "a worker from another company"
                        )}
                      </>
                    ) : (
                      "used a new phone"
                    )}
                  </p>
                  <p className="text-muted-foreground">
                    {formatDateTime(a.at)}. {a.label}. Phone ID {shortDeviceId(a.device_id)}
                  </p>
                </div>
                <Button
                  variant="outline"
                  size="sm"
                  disabled={pending}
                  aria-label={`Mark OK: ${a.worker_name}, ${a.kind} phone`}
                  onClick={() => run(() => markDeviceSeen({ alertId: a.id }), "Marked OK")}
                >
                  OK
                </Button>
              </li>
            );
          })}
        </ul>
        {total > alerts.length && <p className="pt-3 text-muted-foreground">Showing {alerts.length} of {total}.</p>}
      </CardContent>
    </Card>
  );
}
