import "server-only";
import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { MAX_CERTIFICATE_FILES } from "@/lib/photo-limits";
import { CERTIFICATE_BUCKET, createServiceClient } from "@/lib/supabase/service";

const kinds = z.array(z.enum(["jpg", "pdf"])).min(1).max(MAX_CERTIFICATE_FILES);
export type UploadLink = { path: string; url: string };

/**
 * One link for each new file. The browser sends the file straight to storage, because
 * a 5 MB PDF is too big for this server. Storage itself checks the size and the type.
 * Check first that the caller may add files for this worker.
 */
export async function uploadLinks(workerId: string, wanted: unknown): Promise<ActionResult<UploadLink[]>> {
  const parsed = kinds.safeParse(wanted);
  if (!parsed.success) return { ok: false, error: "Choose the photo or PDF again." };
  const bucket = createServiceClient().storage.from(CERTIFICATE_BUCKET);
  const links = await Promise.all(parsed.data.map((kind) => bucket.createSignedUploadUrl(`${workerId}/${randomUUID()}.${kind}`)));
  const failed = links.find((l) => l.error);
  if (failed) {
    console.error("Could not start an upload", failed.error);
    return { ok: false, error: "Could not save. Check your connection and try again." };
  }
  return { ok: true, data: links.flatMap((l) => (l.data ? [{ path: l.data.path, url: l.data.signedUrl }] : [])) };
}

/** True if each file has arrived, belongs to this worker and is on no certificate yet. */
export async function areNewFiles(workerId: string, paths: string[]): Promise<boolean> {
  if (paths.length === 0) return true;
  const name = /^[0-9a-f-]{36}\.(jpg|pdf)$/;
  if (new Set(paths).size !== paths.length || paths.some((p) => !p.startsWith(`${workerId}/`) || !name.test(p.slice(workerId.length + 1)))) return false;
  const db = createServiceClient();
  const [used, ...found] = await Promise.all([
    db.from("certificates").select("id").eq("worker_id", workerId).overlaps("files", paths).limit(1),
    ...paths.map((p) => db.storage.from(CERTIFICATE_BUCKET).info(p)),
  ]);
  return !used.error && used.data.length === 0 && found.every((f) => !f.error);
}
