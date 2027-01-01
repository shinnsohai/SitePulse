"use client";

import { CloudOff } from "lucide-react";
import Link from "next/link";
import { closeHeldClocking } from "@/app/admin/actions";
import { Photo } from "@/components/admin/attendance-table";
import { ToDoList } from "@/components/admin/to-do";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";
import type { HeldClocking } from "@/lib/admin-data";
import { formatDateTime, sgDate } from "@/lib/dates";
import { mapsUrl } from "@/lib/geo";

/** Clockings made without internet that do not fit the worker's records, oldest first. `clockings` is the first of `total`. */
export function HeldClockings({ clockings, total }: { clockings: HeldClocking[]; total: number }) {
  const { pending, run } = useAction();
  if (total === 0) return null;
  return (
    <ToDoList
      icon={CloudOff} title="Offline clockings to check" total={total}
      hint="A phone kept these without internet, and they do not fit the worker's records. Correct the day if needed, then mark it as done."
    >
      <ul className="max-h-96 divide-y overflow-y-auto">
        {clockings.map((c) => {
          const day = sgDate(new Date(c.at));
          return (
            <li key={c.id} className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 py-2.5">
              <div className="flex min-w-0 items-start gap-3">
                <Photo src={c.photoLink ?? undefined} alt={`${c.worker_name}: photo taken`} className="size-14 shrink-0 rounded-lg" />
                <div className="min-w-0">
                  <Link href={`/admin/attendance?from=${day}&to=${day}&q=${encodeURIComponent(c.worker_code)}`} className="font-medium underline-offset-4 hover:underline">
                    {c.worker_name} ({c.worker_code})
                  </Link>
                  <p>{[`Clock ${c.side}, ${formatDateTime(c.at)}`, c.shift && `${c.shift} shift`, c.package_name, c.sub_package_name, c.kiosk && `Kiosk: ${c.kiosk}`].filter(Boolean).join(", ")}</p>
                  <p>{c.reason}</p>
                  <p className="text-muted-foreground">
                    Sent {formatDateTime(c.received_at)}
                    {c.lat !== null && c.lng !== null && <>. <a href={mapsUrl(c.lat, c.lng)} target="_blank" rel="noreferrer" className="underline underline-offset-4">Map</a></>}
                  </p>
                </div>
              </div>
              <Button
                variant="outline" size="sm" disabled={pending} aria-label={`Mark the offline clocking of ${c.worker_name} as done`}
                onClick={() => run(() => closeHeldClocking(c.id), "Marked as done")}
              >
                Mark as done
              </Button>
            </li>
          );
        })}
      </ul>
      {total > clockings.length && <p className="pt-3 text-muted-foreground">Showing {clockings.length} of {total}.</p>}
    </ToDoList>
  );
}
