import type { Metadata } from "next";
import { MyNotices } from "@/components/worker/notices";
import { getTranslator } from "@/lib/i18n/server";
import { loadWorkerNotices } from "@/lib/notices";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Notices" };

export default async function WorkerNoticesPage() {
  const worker = await requireWorker();
  const { language } = await getTranslator();
  const [shown, past] = await Promise.all([loadWorkerNotices(worker.id, language), loadWorkerNotices(worker.id, language, false)]);
  return <MyNotices shown={shown} past={past} />;
}
