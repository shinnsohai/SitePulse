import "server-only";
import { sgDate } from "@/lib/dates";
import { photoCutoff } from "@/lib/leave";
import { createServiceClient, LEAVE_BUCKET } from "@/lib/supabase/service";

/** The photo itself, never a link that could be passed on. Check and write down who opens it first. */
export async function leavePhotoResponse(path: string | null): Promise<Response> {
  const headers = { "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff" };
  if (!path) return new Response("This photo is not here any more.", { status: 404, headers });
  const { data, error } = await createServiceClient().storage.from(LEAVE_BUCKET).download(path);
  if (error) {
    console.error("Could not open a leave photo", error);
    return new Response("The photo could not be opened. Try again.", { status: 502, headers });
  }
  return new Response(data, { headers: { ...headers, "Content-Type": "image/jpeg", "Content-Disposition": "inline" } });
}

/** Deletes the photos that have been kept long enough. The request itself stays. Returns how many went. */
export async function deleteOldLeavePhotos(): Promise<number> {
  const db = createServiceClient();
  const { data, error } = await db
    .from("leave_requests")
    .select("id, photo_path")
    .not("photo_path", "is", null)
    .lt("to_date", photoCutoff(sgDate(new Date())))
    .limit(200);
  if (error) throw new Error(`Could not find old leave photos: ${error.message}`);
  if (data.length === 0) return 0;
  // The file first: a request must not say that a photo is gone while it is still there.
  const removed = await db.storage.from(LEAVE_BUCKET).remove(data.map((r) => r.photo_path!));
  if (removed.error) throw new Error(`Could not delete old leave photos: ${removed.error.message}`);
  const saved = await db
    .from("leave_requests")
    .update({ photo_path: null, photo_deleted_at: new Date().toISOString() })
    .in("id", data.map((r) => r.id));
  if (saved.error) throw new Error(`Could not record deleted leave photos: ${saved.error.message}`);
  return data.length;
}
