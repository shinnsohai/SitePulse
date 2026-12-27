import "server-only";
import { cache } from "react";
import type { Notice } from "@/lib/database.types";
import type { Language } from "@/lib/i18n/translator";
import { signPhotos } from "@/lib/photos";
import { createServiceClient, NOTICE_BUCKET } from "@/lib/supabase/service";

export type WorkerNotice = {
  id: string;
  body: string;
  /** English when the admin gave no translation. */
  language: Language;
  /** Links that expire. */
  photos: string[];
  created_at: string;
  edited_at: string | null;
  read_at: string | null;
};

/** The admin's own words in the worker's language, or the English ones. */
function inLanguage(n: Pick<Notice, "body" | "body_bn" | "body_ta" | "body_zh">, language: Language) {
  const own = language === "en" ? null : n[`body_${language}`];
  return own ? { body: own, language } : { body: n.body, language: "en" as const };
}

/** This worker's notices, newest first: those shown now, or those that have ended. */
export const loadWorkerNotices = cache(async (workerId: string, language: Language, shown = true): Promise<WorkerNotice[]> => {
  const db = createServiceClient();
  const all = await db
    .from("notices_report")
    .select("id, body, body_bn, body_ta, body_zh, photos, created_at, edited_at")
    .eq("is_shown", shown)
    .order("created_at", { ascending: false })
    .limit(100);
  if (all.error) throw new Error(`Could not load notices: ${all.error.message}`);
  if (all.data.length === 0) return [];
  const mine = await db
    .from("notice_audience")
    .select("notice_id, read_at")
    .eq("worker_id", workerId)
    .in("notice_id", all.data.map((n) => n.id));
  if (mine.error) throw new Error(`Could not load notices: ${mine.error.message}`);
  const read = new Map(mine.data.map((r) => [r.notice_id, r.read_at]));
  const theirs = all.data.filter((n) => read.has(n.id));
  const links = await signPhotos(db, NOTICE_BUCKET, theirs.flatMap((n) => n.photos));
  return theirs.map((n) => ({
    id: n.id,
    created_at: n.created_at,
    edited_at: n.edited_at,
    read_at: read.get(n.id) ?? null,
    photos: n.photos.flatMap((path) => links[path] ?? []),
    ...inLanguage(n, language),
  }));
});
