import { NO_TRADE } from "@/lib/attendance-report";
import type { ListItem, TradeRecords } from "@/lib/database.types";
import { NO_EXPIRY } from "@/lib/certificates";
import { expiryStep } from "@/lib/expiry";

/** Stands for workers without a trade, in the address of their page. */
export const NO_TRADE_ID = "none";

export type TradeWorker = {
  id: string;
  worker_code: string;
  full_name: string;
  trade: string | null;
  is_active: boolean;
  permit_expiry: Record<string, string>;
};

/** How many of a worker's certificates have expired, and how many soon will. */
export function certificateDates(expiry: Record<string, string>, today: string) {
  const steps = Object.values(expiry).filter((d) => d && d !== NO_EXPIRY).map((d) => expiryStep(d, today));
  return { expired: steps.filter((s) => s === "expired").length, expiring: steps.filter((s) => s !== null && s !== "expired").length };
}

export type TradeCounts = Pick<ListItem, "id" | "name" | "is_active"> & {
  active: number;
  inactive: number;
  onSite: number;
  /** Certificates of active workers. */
  expired: number;
  expiring: number;
  /** Attendance records kept under this trade, whatever the worker's trade is now. */
  records: number;
  firstDay: string | null;
  lastDay: string | null;
};

/** Every trade by name with its numbers. Workers without a trade come last, if there are any. */
export function countTrades(p: {
  trades: ListItem[];
  workers: TradeWorker[];
  records: TradeRecords[];
  /** IDs of the workers who are clocked in. */
  onSite: Set<string>;
  today: string;
}): TradeCounts[] {
  const workers = Map.groupBy(p.workers, (w) => w.trade);
  const records = new Map(p.records.map((r) => [r.trade, r]));
  const count = (item: Pick<ListItem, "id" | "name" | "is_active">, name: string | null): TradeCounts => {
    const all = workers.get(name) ?? [];
    const active = all.filter((w) => w.is_active);
    const dates = active.map((w) => certificateDates(w.permit_expiry, p.today));
    const kept = name === null ? undefined : records.get(name);
    return {
      id: item.id, name: item.name, is_active: item.is_active,
      active: active.length,
      inactive: all.length - active.length,
      onSite: all.filter((w) => p.onSite.has(w.id)).length,
      expired: dates.reduce((sum, d) => sum + d.expired, 0),
      expiring: dates.reduce((sum, d) => sum + d.expiring, 0),
      records: kept?.records ?? 0,
      firstDay: kept?.first_day ?? null,
      lastDay: kept?.last_day ?? null,
    };
  };
  return [
    ...p.trades.map((t) => count(t, t.name)),
    ...(workers.has(null) ? [count({ id: NO_TRADE_ID, name: NO_TRADE, is_active: true }, null)] : []),
  ];
}

/** Pages that show only this trade. */
export function tradeLinks(t: Pick<TradeCounts, "name" | "firstDay" | "lastDay">) {
  const trade = `trade=${encodeURIComponent(t.name)}`;
  return {
    workers: `/admin/workers?${trade}`,
    certificates: `/admin/certificates?${trade}`,
    dueCertificates: `/admin/certificates?${trade}&show=expired&show=expiring`,
    ppe: `/admin/ppe?${trade}`,
    attendance: t.firstDay && t.lastDay ? `/admin/attendance?${trade}&from=${t.firstDay}&to=${t.lastDay}` : null,
  };
}
