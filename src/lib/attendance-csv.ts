import Papa from "papaparse";
import type { AttendanceReportRow } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { mapsUrl } from "@/lib/geo";

const yesNo = (value: boolean | null) => (value === null ? "" : value ? "Yes" : "No");

export function attendanceCsv(rows: AttendanceReportRow[]): string {
  const records = rows.map((r) => ({
    "Attendance Date": r.attendance_date,
    "Worker ID": r.worker_code,
    "Worker Name": r.worker_name,
    Trade: r.trade ?? "",
    Shift: r.shift,
    "Package Code": r.package_code,
    Package: r.package_name,
    "Sub-Package": r.sub_package_name,
    "Clock In (SGT)": sgTimestamp(r.clock_in_at),
    "Clock Out (SGT)": r.clock_out_at ? sgTimestamp(r.clock_out_at) : "",
    "Total Hours": r.total_hours ?? "",
    Status: r.status,
    "Flag Reason": r.flag_reason ?? "",
    "In Distance (m)": r.clock_in_distance_m ?? "",
    "In Within Fence": yesNo(r.clock_in_within_fence),
    "In Face Distance": r.clock_in_face_match_score ?? "",
    "In Location": mapsUrl(r.clock_in_lat, r.clock_in_lng),
    "Out Distance (m)": r.clock_out_distance_m ?? "",
    "Out Within Fence": yesNo(r.clock_out_within_fence),
    "Out Face Distance": r.clock_out_face_match_score ?? "",
    "Out Location":
      r.clock_out_lat !== null && r.clock_out_lng !== null ? mapsUrl(r.clock_out_lat, r.clock_out_lng) : "",
  }));
  // The BOM makes Excel read names as UTF-8. escapeFormulae stops a name such
  // as "=cmd()" from running when the file is opened.
  return `\uFEFF${Papa.unparse(records, { escapeFormulae: true })}`;
}
