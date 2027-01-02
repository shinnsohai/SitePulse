"use server";

import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { invalid } from "@/lib/admin-action";
import { logEvent } from "@/lib/admin-log";
import { requireAdmin } from "@/lib/admin-auth";
import { CERTIFICATE_BUCKET } from "@/lib/supabase/service";

/** Before a file is saved in the browser. Without an entry there is no file. */
export async function recordExport(file: string, count: number, of: "worker" | "rule set" | "price" | "item" | "change" = "worker"): Promise<ActionResult> {
  const admin = await requireAdmin();
  const parsed = z.object({ file: z.string().trim().min(1).max(120), count: z.number().int().min(0).max(1_000_000), of: z.enum(["worker", "rule set", "price", "item", "change"]) }).safeParse({ file, count, of });
  if (!parsed.success) return invalid(parsed.error);
  const kept = await logEvent(admin.id, "export.made", `${parsed.data.file}, ${parsed.data.count} ${parsed.data.of}${parsed.data.count === 1 ? "" : "s"}`);
  return kept ? { ok: true } : { ok: false, error: "The export could not be written in the logs, so no file was made. Try again." };
}

const PER_REQUEST = 500;
/** Long enough for thousands of files on a slow line. */
const LINK_SECONDS = 2 * 3600;

/** Links to certificate files, by path, after writing the download in the log. Without an entry there are no links. */
export async function startCertificateDownload(input: { file: string; workers: number; paths: string[] }): Promise<ActionResult<Record<string, string>>> {
  const admin = await requireAdmin();
  const parsed = z
    .object({ file: z.string().trim().min(1).max(120), workers: z.number().int().min(1).max(100_000), paths: z.array(z.string().min(1).max(200)).min(1).max(20_000) })
    .safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { file, workers, paths } = parsed.data;
  const kept = await logEvent(admin.id, "export.made", `${file}, ${workers} ${workers === 1 ? "worker" : "workers"}`);
  if (!kept) return { ok: false, error: "The download could not be written in the logs, so no file was made. Try again." };
  const batches = Array.from({ length: Math.ceil(paths.length / PER_REQUEST) }, (_, i) => paths.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST));
  const links: Record<string, string> = {};
  // With the admin's own rights, so the storage rules decide what they may read.
  for (const signed of await Promise.all(batches.map((batch) => admin.supabase.storage.from(CERTIFICATE_BUCKET).createSignedUrls(batch, LINK_SECONDS)))) {
    if (signed.error) {
      console.error("Could not sign certificates", signed.error);
      return { ok: false, error: "Could not open the files. Try again." };
    }
    for (const item of signed.data) if (item.path && item.signedUrl) links[item.path] = item.signedUrl;
  }
  return { ok: true, data: links };
}
