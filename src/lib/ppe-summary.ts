import type { PpeReportRow } from "@/lib/database.types";

export type PpeSummary = {
  inUse: number;
  damaged: number;
  withoutPhoto: number;
  workersWithout: number;
  /** Most damaged first, then by name. */
  byItem: { name: string; inUse: number; damaged: number }[];
};

/** Takes the PPE that workers hold now, so nothing already returned. */
export function summarisePpe(
  rows: Pick<PpeReportRow, "worker_id" | "item_name" | "status" | "photos">[],
  workers: number,
): PpeSummary {
  const items = new Map<string, { name: string; inUse: number; damaged: number }>();
  for (const row of rows) {
    let item = items.get(row.item_name);
    if (!item) items.set(row.item_name, (item = { name: row.item_name, inUse: 0, damaged: 0 }));
    if (row.status === "Damaged") item.damaged += 1;
    else item.inUse += 1;
  }
  const damaged = rows.filter((r) => r.status === "Damaged").length;
  return {
    inUse: rows.length - damaged,
    damaged,
    withoutPhoto: rows.filter((r) => r.photos.length === 0).length,
    workersWithout: Math.max(0, workers - new Set(rows.map((r) => r.worker_id)).size),
    byItem: [...items.values()].sort((a, b) => b.damaged - a.damaged || a.name.localeCompare(b.name)),
  };
}
