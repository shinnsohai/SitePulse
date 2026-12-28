import "server-only";
import type { requireAdmin } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { loadList } from "@/lib/reference-data";
import { countTrades, type TradeWorker } from "@/lib/trades";

type Client = Awaited<ReturnType<typeof requireAdmin>>["supabase"];

export async function loadTrades(supabase: Client) {
  const today = sgDate(new Date());
  const [trades, workers, records, open] = await Promise.all([
    loadList("trades"),
    fetchAll<TradeWorker>((afterId, limit) => {
      const query = supabase.from("workers").select("id, worker_code, full_name, trade, is_active, permit_expiry");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    supabase.from("trade_records").select("*"),
    fetchAll((afterId, limit) => {
      const query = supabase.from("attendance_logs").select("id, worker_id").eq("status", "Clocked In");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  if (records.error) throw new Error(`Could not count the records of trades: ${records.error.message}`);
  workers.sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }));
  const onSite = new Set(open.map((l) => l.worker_id));
  return { today, workers, onSite, trades: countTrades({ trades, workers, records: records.data, onSite, today }) };
}
