import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

const PER_REQUEST = 500;

// A new link for the same photo makes the browser download it again, and pages
// refresh every minute. So this server hands out the same link while it still
// has plenty of time left.
const recent = new Map<string, { link: string; until: number }>();
const SPARE_MS = 15 * 60_000;
const MOST_KEPT = 5000;

function keep(key: string, link: string, seconds: number) {
  if (recent.size >= MOST_KEPT) recent.delete(recent.keys().next().value!);
  recent.set(key, { link, until: Date.now() + seconds * 1000 - SPARE_MS });
}

/** Links that expire, by path. Check first that the caller may see the photos. */
export async function signPhotos(
  supabase: SupabaseClient<Database>,
  bucket: string,
  paths: (string | null | undefined)[],
  seconds = 3600,
) {
  const links: Record<string, string> = {};
  const wanted = [...new Set(paths.filter((path) => typeof path === "string"))].filter((path) => {
    const known = recent.get(`${bucket}/${path}`);
    if (!known || known.until < Date.now()) return true;
    links[path] = known.link;
    return false;
  });
  const batches = Array.from({ length: Math.ceil(wanted.length / PER_REQUEST) }, (_, i) =>
    wanted.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST),
  );
  await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrls(batch, seconds);
      if (error) console.error(`Could not sign photos in ${bucket}`, error);
      for (const item of data ?? []) {
        if (!item.path || !item.signedUrl) continue;
        links[item.path] = item.signedUrl;
        keep(`${bucket}/${item.path}`, item.signedUrl, seconds);
      }
    }),
  );
  return links;
}
