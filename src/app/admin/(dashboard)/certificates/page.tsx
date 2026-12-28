import type { Metadata } from "next";
import { CertificatesManager } from "@/components/admin/certificates-manager";
import { requireAdmin } from "@/lib/admin-auth";
import type { CertificateRow } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { loadList } from "@/lib/reference-data";

export const metadata: Metadata = { title: "Certificates" };

export default async function CertificatesPage({ searchParams }: PageProps<"/admin/certificates">) {
  const { supabase } = await requireAdmin();
  const [records, certificates, workers, { show, q, certificate, trade }] = await Promise.all([
    fetchAll<CertificateRow>((afterId, limit) => {
      const query = supabase.from("certificates_report").select("*").is("ended_at", null).neq("status", "Rejected");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    loadList("permits"),
    fetchAll((afterId, limit) => {
      const query = supabase.from("workers").select("id, worker_code, full_name").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    searchParams,
  ]);
  const byCode = (a: string, b: string) => a.localeCompare(b, "en", { numeric: true });
  // Those to check first, then by worker.
  records.sort(
    (a, b) =>
      Number(b.status === "Waiting") - Number(a.status === "Waiting") ||
      byCode(a.worker_code, b.worker_code) ||
      a.certificate.localeCompare(b.certificate),
  );
  workers.sort((a, b) => byCode(a.worker_code, b.worker_code));
  const initial = { show: [show ?? []].flat(), certificates: [certificate ?? []].flat(), trades: [trade ?? []].flat(), search: [q ?? ""].flat()[0] };
  return (
    <CertificatesManager
      key={JSON.stringify(initial)}
      records={records}
      certificates={certificates}
      workers={workers}
      today={sgDate(new Date())}
      initial={initial}
    />
  );
}
