import type { Metadata } from "next";
import { WorkersManager } from "@/components/admin/workers-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadPpe } from "@/lib/admin-data";
import { sgDate } from "@/lib/dates";
import { NO_EXPIRY } from "@/lib/certificates";
import { expiryStep } from "@/lib/expiry";
import { fetchAll } from "@/lib/fetch-all";
import { signPhotos } from "@/lib/photos";
import { loadCompanies, loadList, loadPackages, loadPpeTypes } from "@/lib/reference-data";
import { workerSites } from "@/lib/work-scope";
import { missingDetails } from "@/lib/worker-details";
import { FACE_BUCKET } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Workers" };

export default async function WorkersPage({ searchParams }: PageProps<"/admin/workers">) {
  const { supabase } = await requireAdmin();
  const [companies, ppeTypes, trades, sites, permits, { packages, subPackages }, ppe, rows, { show, trade, company, q }] = await Promise.all([
    loadCompanies(),
    loadPpeTypes(),
    loadList("trades"),
    loadList("sites"),
    loadList("permits"),
    loadPackages(),
    loadPpe(supabase, { current: true }),
    fetchAll((afterId, limit) => {
      const query = supabase
        .from("workers")
        .select(
          "id, worker_code, full_name, trade, is_active, enrolled_at, face_reference_url, fin, permits, permit_expiry, named_employer, payout_company, wp_no, wp_expires_on, nationality, sites, date_of_birth, passport_no, packages, sub_packages, failed_attempts, locked_until, must_change_pin",
        );
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    searchParams,
  ]);
  const faces = await signPhotos(supabase, FACE_BUCKET, rows.map((w) => w.face_reference_url));
  const today = sgDate(new Date());
  const held = Map.groupBy(ppe, (r) => r.worker_id);
  const workers = rows
    .map(({ face_reference_url, ...w }) => {
      const items = held.get(w.id) ?? [];
      return {
        ...w,
        face: faces[face_reference_url ?? ""] ?? null,
        ppe: items.map((r) => ({ item: r.item_name, sub: r.sub_item_name })),
        ppe_issued: items.map((r) => r.item_name),
        expiring: [w.wp_expires_on, ...Object.values(w.permit_expiry)].some((date) => date && date !== NO_EXPIRY && expiryStep(date, today)),
        undated: Boolean(w.wp_no && !w.wp_expires_on) || w.permits.some((name) => !w.permit_expiry[name]),
        missing: missingDetails({ ...w, sites: workerSites(w, packages), ppe_issued: items.map((r) => r.item_name) }),
      };
    })
    .sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }));
  return (
    <WorkersManager
      workers={workers}
      lists={{ trades, sites, permits }}
      companies={companies}
      key={JSON.stringify([show, trade, company, q])}
      packages={packages}
      subPackages={subPackages}
      ppeTypes={ppeTypes}
      initial={{ show: [show ?? []].flat(), trades: [trade ?? []].flat(), companies: [company ?? []].flat(), search: [q ?? ""].flat()[0] }}
      today={today}
    />
  );
}
