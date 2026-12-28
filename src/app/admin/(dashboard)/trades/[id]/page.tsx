import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { TradeWorkers } from "@/components/admin/trade-workers";
import { requireAdmin } from "@/lib/admin-auth";
import { certificateDates, NO_TRADE_ID } from "@/lib/trades";
import { loadTrades } from "@/lib/trades-data";

export const metadata: Metadata = { title: "Trade" };

export default async function TradePage({ params }: PageProps<"/admin/trades/[id]">) {
  const { supabase } = await requireAdmin();
  const [{ trades, workers, onSite, today }, { id }] = await Promise.all([loadTrades(supabase), params]);
  const trade = trades.find((t) => t.id === id);
  if (!trade) notFound();
  const name = id === NO_TRADE_ID ? null : trade.name;
  return (
    <TradeWorkers
      key={id}
      trade={trade}
      workers={workers
        .filter((w) => w.trade === name)
        .map(({ permit_expiry, ...w }) => ({ ...w, onSite: onSite.has(w.id), ...certificateDates(permit_expiry, today) }))}
      others={trades.filter((t) => t.is_active && t.id !== id && t.id !== NO_TRADE_ID).map((t) => ({ id: t.id, name: t.name }))}
    />
  );
}
