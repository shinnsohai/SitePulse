import { Download } from "lucide-react";
import type { Metadata } from "next";
import { AttendanceTable } from "@/components/admin/attendance-table";
import { Filters } from "@/components/admin/filters";
import { buttonVariants } from "@/components/ui/button";
import { requireAdmin } from "@/lib/admin-auth";
import { loadList, loadPackages } from "@/lib/admin-data";
import { flagMissedClockOuts } from "@/lib/attendance";
import { parseFilters, reportQuery, type SearchParams, SORT_COLUMNS, toQuery } from "@/lib/attendance-report";
import { signPhotos } from "@/lib/photos";
import { FACE_BUCKET } from "@/lib/supabase/service";
import { cn } from "@/lib/utils";

export const metadata: Metadata = { title: "Attendance" };

const PAGE_SIZE = 25;

export default async function AttendancePage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const params = await searchParams;
  const filters = parseFilters(params);

  const [{ packages, subPackages }, trades, counted] = await Promise.all([
    loadPackages(supabase),
    loadList(supabase, "trades"),
    reportQuery(supabase, filters, { count: "exact", head: true }),
  ]);
  if (counted.error) throw new Error(`Could not load attendance: ${counted.error.message}`);
  const total = counted.count ?? 0;
  const pages = Math.max(1, Math.ceil(total / PAGE_SIZE));
  const page = Math.min(pages, Math.max(1, Math.trunc(Number(params.page)) || 1));

  const { data: rows, error } = await reportQuery(supabase, filters)
    .order(SORT_COLUMNS[filters.sort], { ascending: filters.ascending, nullsFirst: false })
    .order("id")
    .range((page - 1) * PAGE_SIZE, page * PAGE_SIZE - 1);
  if (error) throw new Error(`Could not load attendance: ${error.message}`);

  const photos = await signPhotos(
    supabase,
    FACE_BUCKET,
    rows.flatMap((r) => [r.clock_in_reference_url, r.clock_in_photo_url, r.clock_out_reference_url, r.clock_out_photo_url]),
  );
  const query = toQuery(params, Object.keys(params).filter((key) => key !== "page"));

  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Attendance records</h1>
        <a href={`/admin/attendance/export?${query}`} className={cn(buttonVariants())}>
          <Download aria-hidden /> Export CSV
        </a>
      </div>
      <Filters mode="range" packages={packages} subPackages={subPackages} trades={trades.map((t) => t.name)} />
      <AttendanceTable
        rows={rows}
        photos={photos}
        total={total}
        page={page}
        pages={pages}
        sort={filters.sort}
        ascending={filters.ascending}
        query={query.toString()}
      />
    </>
  );
}
