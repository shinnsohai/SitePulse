import type { Metadata } from "next";
import { WorkersManager } from "@/components/admin/workers-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadList, loadPackages, loadPpe, loadPpeTypes } from "@/lib/admin-data";
import { fetchAll } from "@/lib/fetch-all";
import { signPhotos } from "@/lib/photos";
import { FACE_BUCKET } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Workers" };

export default async function WorkersPage({ searchParams }: PageProps<"/admin/workers">) {
  const { supabase } = await requireAdmin();
  const [ppeTypes, trades, sites, permits, { packages }, ppe, rows] = await Promise.all([
    loadPpeTypes(supabase),
    loadList(supabase, "trades"),
    loadList(supabase, "sites"),
    loadList(supabase, "permits"),
    loadPackages(supabase),
    loadPpe(supabase, { current: true }),
    fetchAll((afterId, limit) => {
      const query = supabase
        .from("workers")
        .select(
          "id, worker_code, full_name, trade, is_active, enrolled_at, face_reference_url, fin, permits, named_employer, wp_no, nationality, sites, date_of_birth, passport_no, packages",
        );
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  const faces = await signPhotos(supabase, FACE_BUCKET, rows.map((w) => w.face_reference_url));
  const held = Map.groupBy(ppe, (r) => r.worker_id);
  const workers = rows
    .map(({ face_reference_url, ...w }) => {
      const items = held.get(w.id) ?? [];
      return {
        ...w,
        face: faces[face_reference_url ?? ""] ?? null,
        ppe: items.map((r) => ({ item: r.item_name, sub: r.sub_item_name })),
        ppe_issued: items.map((r) => r.item_name),
      };
    })
    .sort((a, b) => a.worker_code.localeCompare(b.worker_code, "en", { numeric: true }));
  return (
    <WorkersManager
      workers={workers}
      lists={{ trades, sites, permits }}
      packages={packages}
      ppeTypes={ppeTypes}
      initialFilter={(await searchParams).show === "no-ppe" ? ["noPpe"] : []}
    />
  );
}
