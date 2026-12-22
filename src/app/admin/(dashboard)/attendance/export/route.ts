import type { NextRequest } from "next/server";
import { requireAdmin } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { attendanceCsv } from "@/lib/attendance-csv";
import { fetchReport, parseFilters } from "@/lib/attendance-report";

export async function GET(request: NextRequest) {
  const { supabase } = await requireAdmin();
  await flagMissedClockOuts();
  const filters = parseFilters(Object.fromEntries(request.nextUrl.searchParams));
  const rows = await fetchReport(supabase, filters);
  const range = filters.from === filters.to ? filters.from : `${filters.from}_to_${filters.to}`;
  return new Response(attendanceCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="attendance_${range}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
