import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ClockPanel, type OpenRecord } from "@/components/worker/clock-panel";
import { getOpenRecord } from "@/lib/attendance";
import { createServiceClient } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Clock in or out" };

/** How far back a worker sees their own location alerts. */
const ALERT_DAYS = 30;

export default async function WorkerPage() {
  const worker = await requireWorker();
  if (!worker.face_descriptor) redirect("/worker/enroll");

  const db = createServiceClient();
  const since = new Date();
  since.setDate(since.getDate() - ALERT_DAYS);
  const [open, packages, subPackages, alerts] = await Promise.all([
    getOpenRecord(worker.id),
    db.from("packages").select("id, name, is_active").order("name"),
    db.from("sub_packages").select("id, name, package_id, is_active").order("name"),
    db
      .from("location_alerts")
      .select("log_id, side, at, distance_m, package_name")
      .eq("worker_id", worker.id)
      .gte("at", since.toISOString())
      .order("at", { ascending: false })
      .limit(5),
  ]);
  if (packages.error || subPackages.error) throw new Error("Could not load packages");
  if (alerts.error) throw new Error(`Could not load location alerts: ${alerts.error.message}`);

  // An open shift may sit on a package that has since been switched off.
  const openRecord: OpenRecord | null = open && {
    shift: open.shift,
    packageName: packages.data.find((p) => p.id === open.package_id)?.name ?? "",
    subPackageName: subPackages.data.find((s) => s.id === open.sub_package_id)?.name ?? "",
    clockInAt: open.clock_in_at,
  };
  return (
    <ClockPanel
      packages={packages.data.filter((p) => p.is_active)}
      subPackages={subPackages.data.filter((s) => s.is_active)}
      openRecord={openRecord}
      alerts={alerts.data}
    />
  );
}
