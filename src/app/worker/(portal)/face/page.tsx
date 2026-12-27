import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { EnrollFace } from "@/components/worker/enroll-face";
import { getTranslator } from "@/lib/i18n/server";
import { createServiceClient } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Change my face" };

export default async function ChangeFacePage() {
  const worker = await requireWorker();
  if (!worker.face_descriptor) redirect("/worker/enroll");
  const { data } = await createServiceClient().from("face_changes").select("id").eq("worker_id", worker.id).eq("status", "Waiting").limit(1);
  if (data?.length) redirect("/worker/details");
  const { t } = await getTranslator();
  return (
    <>
      <h1 className="font-heading text-3xl font-semibold">{t("Change my face")}</h1>
      <p className="mt-2 mb-5 text-lg">
        {t("Take off your helmet, mask and dark glasses. Your old face works until your supervisor has checked the new one.")}
      </p>
      <EnrollFace change />
      <Link href="/worker/details" className="btn-big mt-4 w-full border border-input bg-card">{t("Back")}</Link>
    </>
  );
}
