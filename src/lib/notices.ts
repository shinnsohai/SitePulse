import "server-only";
import type { Notice } from "@/lib/database.types";
import type { Language } from "@/lib/i18n/translator";
import { createServiceClient } from "@/lib/supabase/service";

export type WorkerNotice = {
  id: string;
  body: string;
  /** English when the admin gave no translation. */
  language: Language;
  created_at: string;
  read_at: string | null;
};

/** The admin's own words in the worker's language, or the English ones. */
function inLanguage(n: Pick<Notice, "body" | "body_bn" | "body_ta" | "body_zh">, language: Language) {
  const own = language === "en" ? null : n[`body_${language}`];
  return own ? { body: own, language } : { body: n.body, language: "en" as const };
}

/** Notices for this worker that are still shown, newest first. */
export async function loadWorkerNotices(workerId: string, language: Language): Promise<WorkerNotice[]> {
  const db = createServiceClient();
  const shown = await db
    .from("notices_report")
    .select("id, body, body_bn, body_ta, body_zh, created_at")
    .eq("is_shown", true)
    .order("created_at", { ascending: false })
    .limit(100);
  if (shown.error) throw new Error(`Could not load notices: ${shown.error.message}`);
  if (shown.data.length === 0) return [];
  const mine = await db
    .from("notice_audience")
    .select("notice_id, read_at")
    .eq("worker_id", workerId)
    .in("notice_id", shown.data.map((n) => n.id));
  if (mine.error) throw new Error(`Could not load notices: ${mine.error.message}`);
  const read = new Map(mine.data.map((r) => [r.notice_id, r.read_at]));
  return shown.data
    .filter((n) => read.has(n.id))
    .map((n) => ({ id: n.id, created_at: n.created_at, read_at: read.get(n.id) ?? null, ...inLanguage(n, language) }));
}
