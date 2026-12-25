import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

const PER_REQUEST = 500;

/** Links that expire, by path. Check first that the caller may see the photos. */
export async function signPhotos(
  supabase: SupabaseClient<Database>,
  bucket: string,
  paths: (string | null | undefined)[],
  seconds = 3600,
) {
  const links: Record<string, string> = {};
  const wanted = [...new Set(paths.filter((path) => typeof path === "string"))];
  const batches = Array.from({ length: Math.ceil(wanted.length / PER_REQUEST) }, (_, i) =>
    wanted.slice(i * PER_REQUEST, (i + 1) * PER_REQUEST),
  );
  await Promise.all(
    batches.map(async (batch) => {
      const { data, error } = await supabase.storage.from(bucket).createSignedUrls(batch, seconds);
      if (error) console.error(`Could not sign photos in ${bucket}`, error);
      for (const item of data ?? []) if (item.path && item.signedUrl) links[item.path] = item.signedUrl;
    }),
  );
  return links;
}
