import "server-only";
import { unstable_cache } from "next/cache";
import type { Company, ListItem } from "@/lib/database.types";
import { createServiceClient } from "@/lib/supabase/service";

// Lists that admins rarely change, kept on the server between requests. Every
// admin action that changes one calls updateTag(REFERENCE), so a change shows at
// once; the time limit covers edits made directly in Supabase. Attendance,
// workers and PPE records are never cached.
//
// These skip row level security: call them only after requireAdmin or requireWorker.
export const REFERENCE = "reference";
const options = { tags: [REFERENCE], revalidate: 300 };
// Add one when a table gains a column, since the cache outlives a deployment.
const VERSION = "1";

export type ListTable = "trades" | "sites" | "permits" | "ppe_items";

// Sizes in number order: Size 8 before Size 10.
const byName = (a: { name: string }, b: { name: string }) => a.name.localeCompare(b.name, "en", { numeric: true });

/** Everything in one list, including switched-off items, since workers and old records still use them. */
export const loadList = unstable_cache(
  async (table: ListTable): Promise<ListItem[]> => {
    const { data, error } = await createServiceClient().from(table).select("*").order("name");
    if (error) throw new Error(`Could not load ${table}: ${error.message}`);
    return data;
  },
  ["list", VERSION],
  options,
);

/** All companies, including switched-off ones. */
export const loadCompanies = unstable_cache(
  async (): Promise<Company[]> => {
    const { data, error } = await createServiceClient().from("companies").select("*").order("name");
    if (error) throw new Error(`Could not load companies: ${error.message}`);
    return data;
  },
  ["companies", VERSION],
  options,
);

/** PPE types and their sub-categories, including switched-off ones. */
export const loadPpeTypes = unstable_cache(
  async () => {
    const db = createServiceClient();
    const [items, subItems] = await Promise.all([db.from("ppe_items").select("*").order("name"), db.from("ppe_sub_items").select("*")]);
    const error = items.error ?? subItems.error;
    if (error) throw new Error(`Could not load PPE types: ${error.message}`);
    return { items: items.data ?? [], subItems: (subItems.data ?? []).sort(byName) };
  },
  ["ppe-types", VERSION],
  options,
);

/** All packages, including switched-off ones, since old records still use them. */
export const loadPackages = unstable_cache(
  async () => {
    const db = createServiceClient();
    const [packages, subPackages] = await Promise.all([db.from("packages").select("*"), db.from("sub_packages").select("*")]);
    const error = packages.error ?? subPackages.error;
    if (error) throw new Error(`Could not load packages: ${error.message}`);
    return { packages: (packages.data ?? []).sort(byName), subPackages: (subPackages.data ?? []).sort(byName) };
  },
  ["packages", VERSION],
  options,
);
