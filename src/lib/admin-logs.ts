import type { SearchParams } from "@/lib/attendance-report";
import { NO_EXPIRY } from "@/lib/certificates";
import type { AdminLog, AdminLogChange, AdminLogItem } from "@/lib/database.types";
import { addDays, formatDate, formatDateTime, isDate, monthName, sgTimestamp } from "@/lib/dates";
import { FIRST_MONTH } from "@/lib/timecard";
import { tableToCsv } from "@/lib/worker-csv";

/** The choices of the "Type" filter. */
export const LOG_TYPES = {
  sign_in: "Sign-ins",
  export: "Exports",
  attendance: "Attendance",
  timecard: "Timecards",
  leave: "Leave",
  pay: "Pay",
  roster: "Roster",
  worker: "Workers",
  certificate: "Certificates and faces",
  ppe: "PPE",
  notice: "Notices",
  setup: "Packages and lists",
  account: "Companies and admins",
} as const;
export type LogType = keyof typeof LOG_TYPES;

const list = (kind: string, name: string, type: LogType): Record<string, [LogType, string]> => ({
  [`${kind}.added`]: [type, `Added ${name}`],
  [`${kind}.edited`]: [type, `Changed ${name}`],
  [`${kind}.on`]: [type, `Switched on ${name}`],
  [`${kind}.off`]: [type, `Switched off ${name}`],
  [`${kind}.deleted`]: [type, `Deleted ${name}`],
});

/** Everything that the database and the app write down, in words. */
const ACTIONS: Record<string, [LogType, string]> = {
  "sign_in.done": ["sign_in", "Signed in"],
  "sign_in.failed": ["sign_in", "Failed sign-in"],
  "export.made": ["export", "Exported a file"],
  "attendance.missed_clock_out": ["attendance", "Marked a missed clock-out"],
  "attendance.added": ["attendance", "Added a clocking"],
  "attendance.edited": ["attendance", "Changed a clocking"],
  "attendance.deleted": ["attendance", "Deleted a clocking"],
  "attendance.brought_back": ["attendance", "Brought back a deleted clocking"],
  "location.seen": ["attendance", "Marked a location as seen"],
  "phone.seen": ["attendance", "Marked a phone as OK"],
  "late.accepted": ["attendance", "Accepted a late clock-in"],
  "late.not_accepted": ["attendance", "Did not accept a late clock-in"],
  "correction.approved": ["attendance", "Approved a correction"],
  "correction.rejected": ["attendance", "Rejected a correction"],
  "held.closed": ["attendance", "Marked an offline clocking as done"],
  "times.corrected": ["attendance", "Corrected the clock times"],
  "timecard.reviewed": ["timecard", "Reviewed timecard days"],
  "timecard.review_undone": ["timecard", "Undid a review"],
  "timecard.approved": ["timecard", "Approved a timecard"],
  "timecard.reopened": ["timecard", "Opened an approved timecard again"],
  "timecard.closed_early": ["timecard", "Closed a month early"],
  "timecard.early_cancelled": ["timecard", "Ended an early closing"],
  "timecard.adjusted": ["timecard", "Changed the Other hours"],
  "timecard.marked": ["timecard", "Marked course or downtime days"],
  "timecard.unmarked": ["timecard", "Took away course or downtime days"],
  "timecard.signed_for": ["timecard", "Signed for a worker"],
  "meal_break.changed": ["timecard", "Changed the meal break"],
  "clock_out_rule.changed": ["timecard", "Changed the clock-out rule"],
  ...list("holiday", "a public holiday", "timecard"),
  "roster.published": ["roster", "Published the roster"],
  "roster.note": ["roster", "Changed a note for the day"],
  "roster.pattern": ["roster", "Gave workers a pattern"],
  "roster.pattern_filled": ["roster", "Filled patterns further"],
  "roster.pattern_stopped": ["roster", "Stopped a pattern"],
  ...list("shift", "a shift", "roster"),
  ...list("pattern", "a pattern", "roster"),
  "package.briefing": ["roster", "Changed the briefing of a package"],
  "role.confirmed": ["roster", "Confirmed the role of a worker"],
  "leave.approved": ["leave", "Approved leave"],
  "leave.rejected": ["leave", "Rejected leave"],
  "leave.cancelled": ["leave", "Cancelled approved leave"],
  "leave.photo_deleted": ["leave", "Deleted an old leave photo"],
  "pay_rules.saved": ["pay", "Changed the pay rules"],
  "pay_rules.on": ["pay", "Switched on a pay rule set"],
  "pay_rules.off": ["pay", "Switched off a pay rule set"],
  "pay_rules.deleted": ["pay", "Deleted pay rules"],
  "pay.saved": ["pay", "Changed the pay of a worker"],
  "pay.deleted": ["pay", "Deleted pay that had not started"],
  "pay.rest_day": ["pay", "Moved a rest day"],
  "pay.month": ["pay", "Changed what is added or taken off in a month"],
  "pay.last_day": ["pay", "Changed the last day of work"],
  "pay.loan_added": ["pay", "Entered a loan"],
  "pay.loan_ended": ["pay", "Changed the end of a loan"],
  "pay.loan_deleted": ["pay", "Deleted a loan"],
  "claims.saved": ["pay", "Changed the claim sheets"],
  "claims.deleted": ["pay", "Deleted from the claim sheets"],
  "subs.saved": ["pay", "Changed a subcontractor or its prices"],
  "subs.deleted": ["pay", "Deleted a price of a subcontractor"],
  "subs.bill": ["pay", "Changed the bill of a subcontractor"],
  "month.submitted": ["pay", "Submitted a claim"],
  "month.certified": ["pay", "Entered the certified amount"],
  "month.approved": ["pay", "Approved a month"],
  "month.paid": ["pay", "Marked a month as paid"],
  "month.undone": ["pay", "Took back a step of a month"],
  "payslips.shown": ["pay", "Showed payslips to workers"],
  "payslips.hidden": ["pay", "Hid payslips from workers"],
  "claims.role": ["pay", "Changed the role claimed"],
  ...list("worker", "a worker", "worker"),
  "worker.imported": ["worker", "Imported workers from a file"],
  "worker.face_reset": ["worker", "Reset a face"],
  "detail_report.answered": ["worker", "Closed a report of wrong details"],
  ...list("certificate", "a certificate", "certificate"),
  "certificate.accepted": ["certificate", "Accepted a certificate"],
  "certificate.rejected": ["certificate", "Rejected a certificate"],
  "certificate.ended": ["certificate", "Ended a certificate"],
  "face.accepted": ["certificate", "Accepted a new face"],
  "face.rejected": ["certificate", "Rejected a new face"],
  "ppe.added": ["ppe", "Issued PPE"],
  "ppe.edited": ["ppe", "Changed a PPE record"],
  "ppe.deleted": ["ppe", "Deleted a PPE record"],
  "ppe.returned": ["ppe", "Marked PPE as returned"],
  "ppe.in_use": ["ppe", "Marked PPE as in use"],
  ...list("ppe_type", "a PPE type", "ppe"),
  ...list("ppe_sub_type", "a PPE sub-category", "ppe"),
  ...list("notice", "a notice", "notice"),
  "notice.added": ["notice", "Posted a notice"],
  "notice.ended": ["notice", "Ended a notice"],
  ...list("package", "a package", "setup"),
  "package.hours": ["setup", "Changed the hours of a package"],
  "sub_package.hours": ["setup", "Changed the hours of a sub-package"],
  ...list("sub_package", "a sub-package", "setup"),
  ...list("trade", "a trade", "setup"),
  "trade.merged": ["setup", "Merged a trade"],
  ...list("site", "a site", "setup"),
  ...list("permit", "a certificate type", "setup"),
  ...list("company", "a company", "account"),
  ...list("kiosk", "a kiosk", "setup"),
  "kiosk.password_reset": ["setup", "Gave a kiosk a new password"],
  "kiosk.phone_signed_out": ["setup", "Signed out a kiosk phone"],
  "admin.added": ["account", "Added an admin"],
  "admin.edited": ["account", "Changed an admin"],
  "admin.removed": ["account", "Removed an admin"],
  "admin.password_reset": ["account", "Gave an admin a new password"],
  "account.name": ["account", "Changed their own name"],
  "account.password": ["account", "Changed their own password"],
  "account.signature": ["account", "Drew their e-sign"],
};
export const actionWords = (action: string) => ACTIONS[action]?.[1] ?? action;
export const actionsOf = (types: LogType[]) => Object.keys(ACTIONS).filter((a) => types.includes(ACTIONS[a][0]));

const FIELDS: Record<string, string> = {
  worker_code: "Worker ID", full_name: "Name", trade: "Trade", designation: "Designation", named_employer: "Work Permit company", payout_company: "Payout company",
  nationality: "Nationality", sites: "Sites", packages: "Packages", sub_packages: "Sub-packages", permits: "Certificates",
  permit_expiry: "Certificate expiry", wp_expires_on: "Work permit expiry", is_active: "Active", fin: "FIN", wp_no: "Work permit number",
  passport_no: "Passport number", date_of_birth: "Date of birth", pass_hash: "PIN", code: "Code", name: "Name", site: "Site",
  site_lat: "Latitude", site_lng: "Longitude", geofence_radius_m: "Circle in metres", logo: "Logo", body: "Text", body_bn: "Bengali text",
  body_ta: "Tamil text", body_zh: "Chinese text", package: "Package", ends_on: "Last day", photos: "Photos", expires_on: "Expiry",
  no_expiry: "No expiry", files: "Files", item: "Item", issued_on: "Issued on", day: "Day", shift: "Shift", sub_package: "Sub-package", clock_in: "Clock-in", clock_out: "Clock-out", other: "Other hours",
  day_start: "Day start", day_end: "Day end", night_start: "Night start", night_end: "Night end", break_hours: "Break in hours",
  meal_over: "Taken off when over this many hours", later_rules: "Later changes, from", early_out: "Early clock-out allowed", role: "Role", companies: "Companies",
  place: "Where to go", contact: "Contact person", precautions: "Precautions", precautions_bn: "Bengali precautions", precautions_ta: "Tamil precautions",
  precautions_zh: "Chinese precautions", note: "Note", note_bn: "Bengali note", note_ta: "Tamil note", note_zh: "Chinese note",
  pay_rules: "Rule set", rate: "Rate", "OT rate": "Own OT rate", "Bonus rate": "Own bonus rate", "Rest day rate": "Own rest day rate", "Public holiday rate": "Own public holiday rate",
  min_hours: "Minimum hours", rest_day: "Rest day", cpf: "CPF applies", pay_from: "Pay from", basis: "Paid by the", kind: "Type", unit: "Amount is for a", reduces: "Less for unpaid days",
  legal_name: "Name on payslips", cost_group: "Cost group", last_day: "Last day of work", monthly: "Each month", loan_ended: "Nothing taken off from", reason: "Reason",
  day_hours: "Hours a day", saturday_hours: "Normal hours on Saturday", week_hours: "Hours a week", days_per_week: "Days a week", unpaid: "Unpaid days by", over_week: "Overtime over the hours of the week", pay_holidays: "Public holidays paid",
  pay_leave: "Leave paid", annual_first: "Annual leave in the first year", annual_step: "More annual leave each year", annual_max: "Most annual leave", sick_days: "MC days", hospital_days: "Hospital leave days",
  joined_on: "Started work on", annual_days: "Annual leave days", opening_year: "Leave year", carried: "Days carried over", annual_used: "Annual leave used", sick_used: "MC used", hospital_used: "Hospital leave used",
  nt: "NT", ot: "OT", bonus: "Bonus", sunday: "Sunday", holiday: "Public holiday", client: "Client", claim_sheet: "Claim sheet", price: "Price", month_days: "Days a month", ot_price: "Overtime an hour", sunday_times: "Sunday times", holiday_times: "Public holiday times", night_times: "Night times", night_from: "Night from", night_to: "Night to",
  is_subcontractor: "Subcontractor", worker: "Worker with their own price", number: "Bill number", amount: "Amount", certified: "Certified amount", paid_on: "Paid on", status: "Status",
  ot_code: "Overtime item code", ordered: "Ordered", ot_ordered: "Overtime ordered", used_before: "Used before", ot_used_before: "Overtime used before", from_date: "From", to_date: "To", payroll: "Payroll", unpaid_days: "Unpaid days", merged_into: "Merged into", records_changed: "Attendance records changed",
  starts: "Start", ends: "Finish", break_minutes: "Break in minutes", steps: "Days",
  records_deleted: "Attendance records deleted",
};

function value(field: string, v: unknown): string {
  if (v === null || v === undefined || v === "") return "empty";
  if (typeof v === "boolean") return v ? "Yes" : "No";
  if (Array.isArray(v)) return v.map((x) => value(field, x)).join(", ");
  if (typeof v !== "string") return String(v);
  if (v === NO_EXPIRY && field === "permit_expiry") return "No expiry";
  if (isDate(v)) return formatDate(v);
  if (/^\d{4}-\d{2}-\d{2}T/.test(v)) return formatDateTime(v);
  return /^\d{2}:\d{2}:00$/.test(v) ? v.slice(0, 5) : v;
}

/** "Trade: Rigger → Welder". A number that must not be kept only says that it changed. */
export function changeWords(c: AdminLogChange, isNew = false): string[] {
  const label = FIELDS[c.field] ?? c.field;
  if (c.hidden) return [`${label} changed`];
  if (c.field === "permit_expiry") {
    const [from, to] = [c.from, c.to].map((v) => (v ?? {}) as Record<string, string>);
    return [...new Set([...Object.keys(from), ...Object.keys(to)])]
      .filter((name) => from[name] !== to[name])
      .map((name) => `${name} expiry: ${value(c.field, from[name])} → ${value(c.field, to[name])}`);
  }
  if (isNew || c.from === undefined) return [`${label}: ${value(c.field, c.to)}`];
  return [`${label}: ${value(c.field, c.from)} → ${value(c.field, c.to)}`];
}

/** "1 Dec 2026 to 9 Dec 2026, 12 Dec 2026" */
export function daysWords(days: string[]): string {
  const runs: [string, string][] = [];
  for (const day of [...new Set(days)].sort()) {
    const last = runs.at(-1);
    if (last && addDays(last[1], 1) === day) last[1] = day;
    else runs.push([day, day]);
  }
  return runs.map(([from, to]) => (from === to ? formatDate(from) : `${formatDate(from)} to ${formatDate(to)}`)).join(", ");
}

const LIST_PAGES: Record<string, string> = {
  notice: "/admin/notices", package: "/admin/packages", sub_package: "/admin/packages", trade: "/admin/trades", site: "/admin/workers",
  permit: "/admin/workers", ppe_type: "/admin/ppe/types", ppe_sub_type: "/admin/ppe/types", company: "/admin/companies", admin: "/admin/admins", kiosk: "/admin/kiosks",
  shift: "/admin/roster/shifts", pattern: "/admin/roster/shifts", pay_rules: "/admin/pay/rules", claims: "/admin/claims/rates", subs: "/admin/pay/subcontractors/prices", holiday: "/admin/rules", meal_break: "/admin/rules", clock_out_rule: "/admin/rules",
};

/** Where to look at what an entry is about. */
function linkOf(action: string, item: AdminLogItem): string | null {
  const kind = action.split(".")[0];
  if (kind === "roster") return `/admin/roster?day=${item.days?.[0] ?? ""}`;
  if (!item.worker_id || kind === "clock_out_rule") return LIST_PAGES[kind] ?? null;
  const q = encodeURIComponent(item.code ?? "");
  if (kind === "pay" && item.month) return `/admin/pay/month?month=${item.month.slice(0, 7)}&q=${q}`;
  if (kind === "pay") return `/admin/pay/workers?q=${q}`;
  if (kind === "claims") return `/admin/money/days?month=${item.days?.[0]?.slice(0, 7) ?? ""}&q=${q}`;
  if (kind === "leave" || kind === "certificate" || kind === "ppe") return `/admin/${kind === "certificate" ? "certificates" : kind}?q=${q}`;
  const day = item.days?.[0];
  const month = item.month?.slice(0, 7) ?? day?.slice(0, 7);
  if (!month) return `/admin/workers?q=${q}`;
  // Before timecards started there is only the attendance record.
  return month < FIRST_MONTH ? `/admin/attendance?from=${day}&to=${day}&q=${q}` : `/admin/timecards/${item.worker_id}?month=${month}`;
}

export type LogLine = { who: string; href: string | null; did: string | null; facts: string[]; reason: string | null };
export function logLine(action: string, item: AdminLogItem): LogLine {
  const about = item.until
    ? [item.about, daysWords([...(item.days ?? []), item.until].filter((d, i, all) => i === 0 || d !== all[0])).replace(", ", " to ")]
    : [item.about, item.days?.length ? daysWords(item.days) : null];
  const month = item.month ? monthName(item.month.slice(0, 7)) : null;
  // The day of an early closing is the last one worked.
  if (action.startsWith("timecard.closed") || action.startsWith("timecard.early")) about[1] = `last day ${about[1]}`;
  const facts = [month, ...about].filter((x): x is string => Boolean(x));
  const worker = [item.code, item.who].filter(Boolean).join(" ");
  return {
    who: worker || facts.shift() || "",
    href: linkOf(item.act ?? action, item),
    did: item.act ? actionWords(item.act) : null,
    facts: [...facts, ...(item.changes ?? []).flatMap((c) => changeWords(c, (item.act ?? action).endsWith(".added")))],
    reason: item.reason || null,
  };
}

/** What a list of entries says before it is opened. */
export function logSubject(items: AdminLogItem[]): string {
  const workers = new Set(items.map((i) => i.worker_id).filter(Boolean)).size;
  if (workers === 0) return `${items.length} items`;
  // A merged trade comes before the workers who had it.
  const thing = items.find((i) => !i.worker_id)?.about;
  return [thing, `${workers} ${workers === 1 ? "worker" : "workers"}`].filter(Boolean).join(", ");
}

export type LogFilters = { from?: string; to?: string; admins: string[]; types: LogType[]; people?: string; hideAutomatic: boolean };
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;
export function parseLogFilters(params: SearchParams): LogFilters {
  const all = (key: string) => [...new Set([params[key] ?? []].flat())].slice(0, 100);
  const day = (key: string) => all(key).find(isDate);
  const [a, b] = [day("from"), day("to")];
  const swap = a && b && a > b;
  return {
    from: swap ? b : a,
    to: swap ? a : b,
    admins: all("admin").filter((v) => UUID.test(v)),
    types: (Object.keys(LOG_TYPES) as LogType[]).filter((t) => all("type").includes(t)),
    // These characters are syntax or wildcards in a PostgREST filter.
    people: all("q")[0]?.replace(/[,()"\\%*_:|]/g, " ").replace(/\s+/g, " ").trim().slice(0, 60) || undefined,
    hideAutomatic: all("auto").includes("hide"),
  };
}

export function logsCsv(entries: AdminLog[]): string {
  const rows = entries.flatMap((e) => {
    const start = [sgTimestamp(e.at), e.admin_name, actionWords(e.action)];
    if (e.items.length === 0) return [[...start, "", e.times > 1 ? `${e.times} times` : "", ""]];
    return e.items.map((item) => {
      const line = logLine(e.action, item);
      const details = [line.did, ...line.facts, e.times > 1 && `${e.times} times`].filter(Boolean).join("; ");
      return [...start, line.who, details, line.reason ?? ""];
    });
  });
  return tableToCsv([["Time (SGT)", "Admin", "Action", "For", "Details", "Reason"], ...rows]);
}
