import type { Metadata } from "next";
import { TradesManager } from "@/components/admin/trades-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadTrades } from "@/lib/trades-data";

export const metadata: Metadata = { title: "Trades" };

export default async function TradesPage() {
  const { supabase } = await requireAdmin();
  const { trades } = await loadTrades(supabase);
  return <TradesManager trades={trades} />;
}
