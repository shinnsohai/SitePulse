import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/lib/database.types";

/** All packages, including switched-off ones, since old records still use them. */
export async function loadPackages(supabase: SupabaseClient<Database>) {
  const [packages, subPackages] = await Promise.all([
    supabase.from("packages").select("*").order("name"),
    supabase.from("sub_packages").select("*").order("name"),
  ]);
  const error = packages.error ?? subPackages.error;
  if (error) throw new Error(`Could not load packages: ${error.message}`);
  return { packages: packages.data ?? [], subPackages: subPackages.data ?? [] };
}
