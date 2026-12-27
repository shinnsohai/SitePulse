import type { NextRequest } from "next/server";
import { fetchLogs, logEvent } from "@/lib/admin-log";
import { logsCsv, parseLogFilters } from "@/lib/admin-logs";
import { requireSuperAdmin } from "@/lib/admin-auth";
import { toParams } from "@/lib/attendance-report";
import type { AdminLog } from "@/lib/database.types";
import { sgDate } from "@/lib/dates";

const PAGE = 1000;

export async function GET(request: NextRequest) {
  const { supabase, id } = await requireSuperAdmin();
  const filters = parseLogFilters(toParams(request.nextUrl.searchParams));
  const entries: AdminLog[] = [];
  for (;;) {
    const page = await fetchLogs(supabase, filters, PAGE, entries.at(-1)?.id);
    entries.push(...page);
    if (page.length < PAGE) break;
  }
  const file = `logs_${sgDate(new Date())}.csv`;
  if (!(await logEvent(id, "export.made", `${file}, ${entries.length} ${entries.length === 1 ? "entry" : "entries"}`))) {
    return new Response("The export could not be written in the logs, so no file was made. Try again.", { status: 503 });
  }
  return new Response(logsCsv(entries), {
    headers: { "Content-Type": "text/csv; charset=utf-8", "Content-Disposition": `attachment; filename="${file}"`, "Cache-Control": "no-store" },
  });
}
