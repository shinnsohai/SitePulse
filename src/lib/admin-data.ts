import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, ListItem, LocationAlert, PpeReportRow } from "@/lib/database.types";
import { fetchAll } from "@/lib/fetch-all";

export type ListTable = "trades" | "sites" | "permits" | "ppe_items";

/** Everything in one list, including switched-off items, since workers and old records still use them. */
export async function loadList(supabase: SupabaseClient<Database>, table: ListTable) {
  const { data, error } = await supabase.from(table).select("*").order("name");
  if (error) throw new Error(`Could not load ${table}: ${error.message}`);
  return data;
}

/** PPE types and their sub-categories, including switched-off ones. */
export async function loadPpeTypes(supabase: SupabaseClient<Database>) {
  const [items, subItems] = await Promise.all([
    loadList(supabase, "ppe_items"),
    supabase.from("ppe_sub_items").select("*").order("name"),
  ]);
  if (subItems.error) throw new Error(`Could not load PPE sub-categories: ${subItems.error.message}`);
  // Sizes in number order: Size 8 before Size 10.
  const byName = (a: ListItem, b: ListItem) => a.name.localeCompare(b.name, "en", { numeric: true });
  return { items, subItems: subItems.data.sort(byName) };
}

/** Every PPE record, or only what workers hold now. */
export function loadPpe(supabase: SupabaseClient<Database>, { current = false } = {}) {
  return fetchAll<PpeReportRow>((afterId, limit) => {
    let query = supabase.from("ppe_report").select("*");
    if (current) query = query.is("returned_at", null);
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
}

const ALERTS_SHOWN = 50;

/** The newest location alerts that no admin has marked seen, and how many there are in all. */
export async function loadLocationAlerts(
  supabase: SupabaseClient<Database>,
): Promise<{ alerts: LocationAlert[]; total: number }> {
  const { data, count, error } = await supabase
    .from("location_alerts")
    .select("*", { count: "exact" })
    .is("seen_at", null)
    .order("at", { ascending: false })
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load location alerts: ${error.message}`);
  return { alerts: data, total: count ?? data.length };
}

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
