import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { Suspense } from "react";
import { ClockPanel } from "@/components/worker/clock-panel";
import { ClockReminders } from "@/components/worker/clock-reminders";
import { ExpiryWarnings } from "@/components/worker/expiry-warnings";
import { SignReminder } from "@/components/worker/sign-reminder";
import { UnreadNotices } from "@/components/worker/notices";
import { RosterCards } from "@/components/worker/roster-cards";
import { getOpenRecord } from "@/lib/attendance";
import { addDays, sgDate } from "@/lib/dates";
import { isUrgent, WARN_DAYS } from "@/lib/expiry";
import { getTranslator } from "@/lib/i18n/server";
import { loadWorkerNotices } from "@/lib/notices";
import type { OpenRecord } from "@/lib/offline-types";
import { loadReminderSetup } from "@/lib/push";
import { loadPackages } from "@/lib/reference-data";
import { createServiceClient } from "@/lib/supabase/service";
import { cardsToShow, withRoster } from "@/lib/roster";
import { clockScope } from "@/lib/work-scope";
import { loadToSign } from "@/lib/timecards";
import { loadWorkerRosterSafely } from "@/lib/worker-roster";
import { requireWorker } from "@/lib/worker-session";
import { markRosterRead } from "@/app/worker/actions";

export const metadata: Metadata = { title: "Clock in or out" };

/** How far back a worker sees their own location alerts. */
const ALERT_DAYS = 30;

/** Appears when it is ready, so that nobody waits for it before clocking in. */
async function ToSign({ workerId }: { workerId: string }) {
  const toSign = await loadToSign(workerId).catch((e) => console.error("Could not load what is left to sign", e));
  return toSign ? <SignReminder {...toSign} /> : null;
}

export default async function WorkerPage() {
  const worker = await requireWorker();
  if (!worker.face_descriptor) redirect("/worker/enroll");

  const { language } = await getTranslator();
  const today = sgDate(new Date());
  const db = createServiceClient();
  const since = new Date();
  since.setDate(since.getDate() - ALERT_DAYS);
  const [open, { packages, subPackages }, alerts, expiring, notices, reminders, roster] = await Promise.all([
    getOpenRecord(worker.id),
    loadPackages(),
    db
      .from("location_alerts")
      .select("log_id, side, at, distance_m, package_name")
      .eq("worker_id", worker.id)
      .gte("at", since.toISOString())
      .order("at", { ascending: false })
      .limit(5),
    db
      .from("document_expiry")
      .select("permit, expires_on")
      .eq("worker_id", worker.id)
      .lte("expires_on", addDays(today, WARN_DAYS))
      .order("expires_on"),
    loadWorkerNotices(worker.id, language),
    loadReminderSetup(worker.id),
    loadWorkerRosterSafely(worker.id, language),
  ]);
  if (alerts.error) throw new Error(`Could not load location alerts: ${alerts.error.message}`);
  if (expiring.error) throw new Error(`Could not load expiry dates: ${expiring.error.message}`);

  const expiry = <ExpiryWarnings documents={expiring.data} today={today} />;
  const urgent = expiring.data.some((d) => isUrgent(d.expires_on, today));

  // An open shift may sit on a package that has since been switched off.
  const openRecord: OpenRecord | null = open && {
    shift: open.shift,
    packageName: packages.find((p) => p.id === open.package_id)?.name ?? "",
    subPackageName: subPackages.find((s) => s.id === open.sub_package_id)?.name ?? "",
    clockInAt: open.clock_in_at,
  };
  return (
    <ClockPanel
      worker={{ id: worker.id, name: worker.full_name }}
      {...withRoster(clockScope(worker, packages, subPackages), roster, new Date())}
      openRecord={openRecord}
      alerts={alerts.data}
      below={
        <>
          <Suspense>
            <ToSign workerId={worker.id} />
          </Suspense>
          {!urgent && expiry}
          {reminders && <ClockReminders setup={reminders} offer />}
        </>
      }
    >
      <RosterCards cards={cardsToShow(roster.cards, today)} onRead={markRosterRead} />
      <UnreadNotices notices={notices.filter((n) => !n.read_at)} />
      {urgent && expiry}
    </ClockPanel>
  );
}
