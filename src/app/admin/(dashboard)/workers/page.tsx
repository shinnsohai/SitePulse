import type { Metadata } from "next";
import { WorkersManager } from "@/components/admin/workers-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadTrades } from "@/lib/admin-data";
import { fetchAll } from "@/lib/fetch-all";

export const metadata: Metadata = { title: "Workers" };

export default async function WorkersPage() {
  const { supabase } = await requireAdmin();
  const tradeList = loadTrades(supabase);
  const workers = await fetchAll((afterId, limit) => {
    const query = supabase.from("workers").select("id, worker_code, full_name, trade, is_active, enrolled_at");
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
  workers.sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }));
  return <WorkersManager workers={workers} trades={await tradeList} />;
}
