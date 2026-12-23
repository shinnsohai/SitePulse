import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";
import { PPE_BUCKET } from "@/lib/supabase/service";

const SECONDS = 600;

/** Short-lived links to PPE photos, by path. Check first that the caller may see them. */
export async function signPpePhotos(supabase: SupabaseClient<Database>, paths: (string | null | undefined)[]) {
  const links: Record<string, string> = {};
  const wanted = paths.filter((path) => typeof path === "string");
  if (wanted.length === 0) return links;
  const { data, error } = await supabase.storage.from(PPE_BUCKET).createSignedUrls(wanted, SECONDS);
  if (error) console.error("Could not sign PPE photos", error);
  for (const item of data ?? []) if (item.path && item.signedUrl) links[item.path] = item.signedUrl;
  return links;
}
