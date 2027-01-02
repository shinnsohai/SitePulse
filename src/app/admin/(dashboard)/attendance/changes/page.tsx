import type { Metadata } from "next";
import { ChangeFilters, ChangeList, ChangesExport } from "@/components/admin/attendance-changes";
import { ViewSwitch } from "@/components/admin/view-switch";
import { requireAdmin } from "@/lib/admin-auth";
import { fetchChanges, hoursMoved, parseChangeFilters } from "@/lib/attendance-changes";
import type { SearchParams } from "@/lib/attendance-report";
import { signPhotos } from "@/lib/photos";
import { FACE_BUCKET } from "@/lib/supabase/service";

export const metadata: Metadata = { title: "Attendance changes" };

export default async function ChangesPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  const filters = parseChangeFilters(await searchParams);
  const found = await fetchChanges(supabase, filters);
  const admins = [...new Set([...found.map((c) => c.admin_name), ...filters.admins])].sort((a, b) => a.localeCompare(b));
  const rows = filters.admins.length ? found.filter((c) => filters.admins.includes(c.admin_name)) : found;
  const photos = await signPhotos(supabase, FACE_BUCKET, rows.flatMap((c) => [c.photo_in, c.photo_out]));
  const moved = rows.reduce((sum, c) => sum + hoursMoved(c), 0);
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Attendance changes</h1>
        <div className="flex flex-wrap items-center gap-3">
          <ViewSwitch current="changes" />
          <ChangesExport rows={rows} />
        </div>
      </div>
      <p className="max-w-3xl text-muted-foreground">
        Every clocking that an admin added, changed or deleted, newest first. Nobody can change or remove an entry here. What workers clocked themselves is not in this list.
      </p>
      <ChangeFilters filters={filters} admins={admins} />
      <ChangeList key={JSON.stringify(filters)} rows={rows} photos={photos} moved={Math.round(moved * 100) / 100} />
    </>
  );
}
