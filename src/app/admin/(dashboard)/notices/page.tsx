import type { Metadata } from "next";
import { NoticesManager } from "@/components/admin/notices-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { sgDate } from "@/lib/dates";
import { signPhotos } from "@/lib/photos";
import { loadList, loadPackages } from "@/lib/reference-data";
import { NOTICE_BUCKET } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Notices" };

const NOTICES_SHOWN = 100;

export default async function NoticesPage() {
  const { supabase } = await requireAdmin();
  const [{ data, error }, { packages }, sites] = await Promise.all([
    supabase.from("notices_report").select("*").order("created_at", { ascending: false }).limit(NOTICES_SHOWN),
    loadPackages(),
    loadList("sites"),
  ]);
  if (error) throw new Error(`Could not load notices: ${error.message}`);
  const photos = await signPhotos(supabase, NOTICE_BUCKET, data.flatMap((n) => n.photos));
  return (
    <NoticesManager
      notices={data}
      photos={photos}
      sites={sites.filter((s) => s.is_active).map((s) => s.name)}
      packages={packages.filter((p) => p.is_active).map(({ id, name, site }) => ({ id, name: site ? `${site} > ${name}` : name }))}
      today={sgDate(new Date())}
    />
  );
}
