import type { Metadata } from "next";
import { PpeList } from "@/components/worker/ppe-list";
import { sgDate } from "@/lib/dates";
import { signPhotos } from "@/lib/photos";
import { loadPpeTypes } from "@/lib/reference-data";
import { createServiceClient, PPE_BUCKET } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My PPE" };

export default async function WorkerPpePage() {
  const worker = await requireWorker();
  const db = createServiceClient();
  const [{ data, error }, types] = await Promise.all([
    db.from("ppe_report")
    .select("id, item_name, sub_item_name, issued_on, photos, status, damage_note, damage_reported_at")
    .eq("worker_id", worker.id)
    .is("returned_at", null)
    .order("item_name"),
    loadPpeTypes(),
  ]);
  if (error) throw new Error(`Could not load PPE: ${error.message}`);
  const links = await signPhotos(db, PPE_BUCKET, data.flatMap((r) => r.photos));
  return (
    <PpeList
      items={data.map(({ photos, ...item }) => ({ ...item, photos: photos.map((path) => links[path] ?? null) }))}
      types={{
        items: types.items.filter((i) => i.is_active).map(({ id, name }) => ({ id, name })),
        subItems: types.subItems.filter((s) => s.is_active).map(({ id, name, ppe_item_id }) => ({ id, name, ppe_item_id })),
      }}
      today={sgDate(new Date())}
    />
  );
}
