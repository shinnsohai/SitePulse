import type { Metadata } from "next";
import { LanguagePicker } from "@/components/worker/language";
import { MyDetails } from "@/components/worker/my-details";
import { ClockReminders } from "@/components/worker/clock-reminders";
import { sgDate } from "@/lib/dates";
import { getTranslator } from "@/lib/i18n/server";
import { ON_TRIAL } from "@/lib/i18n/translator";
import { loadReminderSetup } from "@/lib/push";
import { loadPackages } from "@/lib/reference-data";
import { createServiceClient } from "@/lib/supabase/service";
import { workerSites } from "@/lib/work-scope";
import { maskFin } from "@/lib/worker-details";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My details" };

export default async function WorkerDetailsPage() {
  const worker = await requireWorker();
  const { t } = await getTranslator();
  const db = createServiceClient();
  const [details, report, { packages, subPackages }, reminders] = await Promise.all([
    db.from("workers").select("permits, permit_expiry, wp_no, wp_expires_on, sites").eq("id", worker.id).single(),
    db.from("detail_reports").select("note, created_at, resolved_at, reply").eq("worker_id", worker.id).order("created_at", { ascending: false }).limit(1),
    loadPackages(),
    loadReminderSetup(worker.id),
  ]);
  const error = details.error ?? report.error;
  if (error || !details.data) throw new Error(`Could not load your details: ${error?.message}`);
  const { permits, permit_expiry, wp_no, wp_expires_on, sites } = details.data;

  return (
    <MyDetails
      details={{
        full_name: worker.full_name,
        worker_code: worker.worker_code,
        trade: worker.trade,
        permits: permits.map((name) => ({ name, expires_on: permit_expiry[name] ?? null })),
        packages: packages
          .filter((p) => worker.packages.includes(p.code))
          .map((p) => [p.name, ...subPackages.filter((s) => s.package_id === p.id && worker.sub_packages.includes(s.id)).map((s) => s.name)].join(", ")),
        sites: workerSites({ packages: worker.packages, sites }, packages),
        // Hidden here, so that the whole number never reaches the phone.
        work_permit: wp_no && maskFin(wp_no),
        wp_expires_on,
      }}
      report={report.data?.[0] ?? null}
      today={sgDate(new Date())}
    >
      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="text-xl font-semibold">{t("Language")}</h2>
        <LanguagePicker large />
        {ON_TRIAL.length > 0 && <p className="text-base text-muted-foreground">{t("New languages are on trial. If the words look wrong, tell your supervisor.")}</p>}
      </section>
      {reminders && <ClockReminders setup={reminders} />}
    </MyDetails>
  );
}
