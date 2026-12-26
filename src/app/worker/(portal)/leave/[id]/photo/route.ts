import { z } from "zod";
import { leavePhotoResponse } from "@/lib/leave-photos";
import { createServiceClient } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

/** A worker's own photo. Every opening is written down. */
export async function GET(_: Request, { params }: { params: Promise<{ id: string }> }) {
  const worker = await requireWorker();
  const id = z.uuid().safeParse((await params).id);
  if (!id.success) return leavePhotoResponse(null);
  const db = createServiceClient();
  const { data, error } = await db.from("leave_requests").select("photo_path").eq("id", id.data).eq("worker_id", worker.id).maybeSingle();
  if (error) throw new Error(`Could not load the leave request: ${error.message}`);
  if (!data?.photo_path) return leavePhotoResponse(null);
  const saved = await db.from("leave_photo_views").insert({ leave_id: id.data, by_worker: true, viewer_name: worker.full_name });
  if (saved.error) throw new Error(`Could not write down who opened the photo: ${saved.error.message}`);
  return leavePhotoResponse(data.photo_path);
}
