import Papa from "papaparse";
import type { AttendanceReportRow, ClockDevice } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { shortDeviceId } from "@/lib/device-info";
import { mapsUrl } from "@/lib/geo";

const yesNo = (value: boolean | null) => (value === null ? "" : value ? "Yes" : "No");
const time = (iso: string | null | undefined) => (iso ? sgTimestamp(iso) : "");
const place = (lat: number | null, lng: number | null) => (lat !== null && lng !== null ? mapsUrl(lat, lng) : "");
const fence = (within: boolean | null, uncertain: boolean) => (uncertain ? "Uncertain" : yesNo(within));

const deviceColumns = (side: "In" | "Out", d: ClockDevice | null) => ({
  [`${side} Phone`]: d ? `${d.device_type}; ${d.browser}` : "",
  [`${side} Phone ID`]: d ? shortDeviceId(d.device_id) : "",
  [`${side} Kiosk`]: d?.kiosk ?? "",
  [`${side} Saved Offline`]: d ? yesNo(Boolean(d.received_at)) : "",
  [`${side} Sent (SGT)`]: time(d?.received_at),
  [`${side} New Phone`]: d ? yesNo(d.is_new) : "",
  [`${side} IP Address`]: d?.ip ?? "",
});

export function attendanceCsv(rows: AttendanceReportRow[]): string {
  const records = rows.map((r) => ({
    "Attendance Date": r.attendance_date,
    "Worker ID": r.worker_code,
    "Worker Name": r.worker_name,
    Trade: r.trade ?? "",
    // Empty while an admin must still confirm it.
    Role: r.role ?? (r.rostered ? "" : (r.trade ?? "")),
    Shift: r.shift,
    Site: r.site ?? "",
    "Package Code": r.package_code,
    Package: r.package_name,
    "Sub-Package": r.sub_package_name,
    "Assigned Package": yesNo(!r.package_unassigned),
    "As Rostered": yesNo(r.rostered ? false : r.role ? true : null),
    "Clock In (SGT)": sgTimestamp(r.clock_in_at),
    "Clock Out (SGT)": time(r.clock_out_at),
    "Total Hours": r.total_hours ?? "",
    Status: r.status,
    "Flag Reason": r.flag_reason ?? "",
    Corrected: yesNo(r.corrected_at !== null),
    "In Before Correction (SGT)": time(r.last_change?.before?.clock_in),
    "Out Before Correction (SGT)": time(r.last_change?.before?.clock_out),
    "Correction Reason": r.last_change?.reason ?? "",
    "Corrected By": r.last_change?.admin_name ?? "",
    "In Distance (m)": r.clock_in_distance_m ?? "",
    "In Within Fence": r.clock_in_lat === null ? "" : fence(r.clock_in_within_fence, r.clock_in_location_uncertain),
    "In GPS Accuracy (m)": r.clock_in_accuracy_m ?? "",
    "In Face Distance": r.clock_in_face_match_score ?? "",
    "In Location": place(r.clock_in_lat, r.clock_in_lng),
    "Out Distance (m)": r.clock_out_distance_m ?? "",
    "Out Within Fence": fence(r.clock_out_within_fence, r.clock_out_location_uncertain),
    "Out GPS Accuracy (m)": r.clock_out_accuracy_m ?? "",
    "Out Face Distance": r.clock_out_face_match_score ?? "",
    "Out Location": place(r.clock_out_lat, r.clock_out_lng),
    ...deviceColumns("In", r.clock_in_device),
    ...deviceColumns("Out", r.clock_out_device),
  }));
  // The BOM makes Excel read names as UTF-8. escapeFormulae stops a name such
  // as "=cmd()" from running when the file is opened.
  return `\uFEFF${Papa.unparse(records, { escapeFormulae: true })}`;
}
