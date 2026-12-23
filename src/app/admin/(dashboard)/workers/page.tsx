import type { Metadata } from "next";
import { WorkersManager } from "@/components/admin/workers-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadList, loadPpe } from "@/lib/admin-data";
import { fetchAll } from "@/lib/fetch-all";

export const metadata: Metadata = { title: "Workers" };

export default async function WorkersPage({ searchParams }: PageProps<"/admin/workers">) {
  const { supabase } = await requireAdmin();
  const [ppeTypes, trades, sites, ppe, rows] = await Promise.all([
    loadList(supabase, "ppe_items"),
    loadList(supabase, "trades"),
    loadList(supabase, "sites"),
    loadPpe(supabase, { current: true }),
    fetchAll((afterId, limit) => {
    const query = supabase
        .from("workers")
        .select(
          "id, worker_code, full_name, trade, is_active, enrolled_at, fin, designation, permit_list, named_employer, wp_no, nationality, sites, date_of_birth, passport_no",
        );
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  }),
  ]);
  const held = Map.groupBy(ppe, (r) => r.worker_id);
  const workers = rows.map((w) => ({ ...w, ppe_issued: (held.get(w.id) ?? []).map((r) => r.item_name) }));
  workers.sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }));
  return <WorkersManager workers={workers} lists={{ trades, sites }} ppeTypes={ppeTypes} initialFilter={(await searchParams).show === "no-ppe" ? "noPpe" : "all"} />;
}
