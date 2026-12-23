import type { Metadata } from "next";
import { PpeList } from "@/components/worker/ppe-list";
import { signPpePhotos } from "@/lib/ppe-photos";
import { createServiceClient } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My PPE" };

export default async function WorkerPpePage() {
  const worker = await requireWorker();
  const db = createServiceClient();
  const { data, error } = await db
    .from("ppe_report")
    .select("id, item_name, sub_item_name, issued_on, photo_url, status, damage_note, damage_reported_at")
    .eq("worker_id", worker.id)
    .is("returned_at", null)
    .order("item_name");
  if (error) throw new Error(`Could not load PPE: ${error.message}`);
  const photos = await signPpePhotos(db, data.map((r) => r.photo_url));
  return (
    <PpeList items={data.map(({ photo_url, ...item }) => ({ ...item, photo: photos[photo_url ?? ""] ?? null }))} />
  );
}
