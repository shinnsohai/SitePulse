import type { NextRequest } from "next/server";
import { logEvent } from "@/lib/admin-log";
import { requireAdmin } from "@/lib/admin-auth";
import { flagMissedClockOuts } from "@/lib/attendance";
import { attendanceCsv } from "@/lib/attendance-csv";
import { fetchReport, parseFilters, toParams } from "@/lib/attendance-report";

export async function GET(request: NextRequest) {
  const { supabase, id } = await requireAdmin();
  await flagMissedClockOuts();
  const filters = parseFilters(toParams(request.nextUrl.searchParams));
  const rows = await fetchReport(supabase, filters);
  const range = filters.from === filters.to ? filters.from : `${filters.from}_to_${filters.to}`;
  const kept = await logEvent(id, "export.made", `attendance_${range}.csv, ${rows.length} ${rows.length === 1 ? "record" : "records"}`);
  if (!kept) return new Response("The export could not be written in the logs, so no file was made. Try again.", { status: 503 });
  return new Response(attendanceCsv(rows), {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="attendance_${range}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
