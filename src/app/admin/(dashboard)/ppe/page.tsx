import type { Metadata } from "next";
import { PpeManager } from "@/components/admin/ppe-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPpe, loadPpeTypes } from "@/lib/admin-data";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";

export const metadata: Metadata = { title: "PPE" };

export default async function PpePage({ searchParams }: PageProps<"/admin/ppe">) {
  const { supabase } = await requireAdmin();
  const [records, types, workers, { show, q }] = await Promise.all([
    loadPpe(supabase),
    loadPpeTypes(supabase),
    fetchAll((afterId, limit) => {
      const query = supabase.from("workers").select("id, worker_code, full_name").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    searchParams,
  ]);
  // Damage reports first, then the newest issue.
  records.sort(
    (a, b) =>
      Number(b.status === "Damaged") - Number(a.status === "Damaged") ||
      (b.issued_on ?? "").localeCompare(a.issued_on ?? "") ||
      a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }),
  );
  workers.sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }));
  const search = typeof q === "string" ? q : "";
  const filter = typeof show === "string" ? show : "";
  return (
    <PpeManager
      key={`${filter}|${search}`}
      records={records}
      types={types}
      workers={workers}
      today={sgDate(new Date())}
      initialFilter={filter}
      initialSearch={search}
    />
  );
}
