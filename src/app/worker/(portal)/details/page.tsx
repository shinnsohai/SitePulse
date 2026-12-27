import type { Metadata } from "next";
import { LanguagePicker } from "@/components/worker/language";
import { MyCertificates } from "@/components/worker/my-certificates";
import { MyDetails } from "@/components/worker/my-details";
import { MyFace } from "@/components/worker/my-face";
import { MySignature } from "@/components/worker/my-signature";
import { ClockReminders } from "@/components/worker/clock-reminders";
import { sgDate } from "@/lib/dates";
import { getTranslator } from "@/lib/i18n/server";
import { ON_TRIAL } from "@/lib/i18n/translator";
import { loadReminderSetup } from "@/lib/push";
import { signPhotos } from "@/lib/photos";
import { loadList, loadPackages } from "@/lib/reference-data";
import { loadSignature } from "@/lib/signatures";
import { CERTIFICATE_BUCKET, createServiceClient, FACE_BUCKET } from "@/lib/supabase/service";
import { workerSites } from "@/lib/work-scope";
import { maskFin } from "@/lib/worker-details";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My details" };

export default async function WorkerDetailsPage() {
  const worker = await requireWorker();
  const { t } = await getTranslator();
  const db = createServiceClient();
  const [details, report, { packages, subPackages }, reminders, certificates, listed, faceChange, signature] = await Promise.all([
    db.from("workers").select("wp_no, wp_expires_on, sites").eq("id", worker.id).single(),
    db.from("detail_reports").select("note, created_at, resolved_at, reply").eq("worker_id", worker.id).order("created_at", { ascending: false }).limit(1),
    loadPackages(),
    loadReminderSetup(worker.id),
    db.from("certificates_report").select("*").eq("worker_id", worker.id).is("ended_at", null).order("created_at", { ascending: false }),
    loadList("permits"),
    db.from("face_changes").select("status, decision_note").eq("worker_id", worker.id).order("created_at", { ascending: false }).limit(1),
    loadSignature({ worker_id: worker.id }),
  ]);
  const error = details.error ?? report.error ?? certificates.error ?? faceChange.error;
  if (error || !details.data) throw new Error(`Could not load your details: ${error?.message}`);
  // One that was not accepted is shown until there is a newer one.
  const rows = certificates.data ?? [];
  const mine = rows
    .filter((c) => c.status !== "Rejected" || rows.find((other) => other.permit_id === c.permit_id)?.id === c.id)
    .sort((a, b) => a.certificate.localeCompare(b.certificate));
  const [files, faces] = await Promise.all([
    signPhotos(db, CERTIFICATE_BUCKET, mine.flatMap((c) => c.files)),
    signPhotos(db, FACE_BUCKET, [worker.face_reference_url]),
  ]);
  const today = sgDate(new Date());
  const { wp_no, wp_expires_on, sites } = details.data;

  return (
    <MyDetails
      details={{
        full_name: worker.full_name,
        worker_code: worker.worker_code,
        trade: worker.trade,
        packages: packages
          .filter((p) => worker.packages.includes(p.code))
          .map((p) => [p.name, ...subPackages.filter((s) => s.package_id === p.id && worker.sub_packages.includes(s.id)).map((s) => s.name)].join(", ")),
        sites: workerSites({ packages: worker.packages, sites }, packages),
        // Hidden here, so that the whole number never reaches the phone.
        work_permit: wp_no && maskFin(wp_no),
        wp_expires_on,
      }}
      report={report.data?.[0] ?? null}
      today={today}
    >
      <MyCertificates
        certificates={mine.map((c) => ({
          id: c.id, name: c.certificate, status: c.status, expires_on: c.expires_on, no_expiry: c.no_expiry, decision_note: c.decision_note,
          files: c.files.map((path) => ({ path, url: files[path] ?? null })),
        }))}
        // One at a time: what waits cannot be sent again.
        choices={listed.filter((p) => p.is_active && !mine.some((c) => c.permit_id === p.id && c.status === "Waiting")).map(({ id, name }) => ({ id, name }))}
        today={today}
      />
      {worker.face_descriptor && <MyFace photo={faces[worker.face_reference_url ?? ""] ?? null} change={faceChange.data?.[0] ?? null} />}
      <MySignature url={signature?.url ?? null} />
      <section className="space-y-3 rounded-xl border bg-card p-5">
        <h2 className="text-xl font-semibold">{t("Language")}</h2>
        <LanguagePicker large />
        {ON_TRIAL.length > 0 && <p className="text-base text-muted-foreground">{t("New languages are on trial. If the words look wrong, tell your supervisor.")}</p>}
      </section>
      {reminders && <ClockReminders setup={reminders} />}
    </MyDetails>
  );
}
