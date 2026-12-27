"use server";

import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { invalid } from "@/lib/admin-action";
import { logEvent } from "@/lib/admin-log";
import { requireAdmin } from "@/lib/admin-auth";

/** Before a file is saved in the browser. Without an entry there is no file. */
export async function recordExport(file: string, count: number): Promise<ActionResult> {
  const admin = await requireAdmin();
  const parsed = z.object({ file: z.string().trim().min(1).max(120), count: z.number().int().min(0).max(1_000_000) }).safeParse({ file, count });
  if (!parsed.success) return invalid(parsed.error);
  const kept = await logEvent(admin.id, "export.made", `${parsed.data.file}, ${parsed.data.count} ${parsed.data.count === 1 ? "worker" : "workers"}`);
  return kept ? { ok: true } : { ok: false, error: "The export could not be written in the logs, so no file was made. Try again." };
}
