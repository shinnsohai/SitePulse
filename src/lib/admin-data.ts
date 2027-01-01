import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import { fetchColumns, parseFilters, type ReportFilters } from "@/lib/attendance-report";
import type { CertificateRow, CorrectionRow, Database, DetailReportRow, DeviceAlertRow, DocumentExpiry, FaceChangeRow, HeldClockingRow, LeaveRow, LocationAlert, PpeReportRow, StillClockedIn, RoleToConfirm } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { WARN_DAYS } from "@/lib/expiry";
import { fetchAll } from "@/lib/fetch-all";
import { leaveMatches } from "@/lib/leave";
import { LOOK_BACK_DAYS, lookBackFrom, type MissingWorker, type NotClockedIn, notClockedIn } from "@/lib/not-clocked-in";
import { signPhotos } from "@/lib/photos";
import { loadPackages } from "@/lib/reference-data";
import { createServiceClient, FACE_BUCKET } from "@/lib/supabase/service";

/** Every PPE record, or only what workers hold now. */
export function loadPpe(supabase: SupabaseClient<Database>, { current = false } = {}) {
  return fetchAll<PpeReportRow>((afterId, limit) => {
    let query = supabase.from("ppe_report").select("*");
    if (current) query = query.is("returned_at", null);
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
}

const ALERTS_SHOWN = 50;

/** The newest location alerts that no admin has marked seen, and how many there are in all. */
export async function loadLocationAlerts(
  supabase: SupabaseClient<Database>,
): Promise<{ alerts: LocationAlert[]; total: number }> {
  const { data, count, error } = await supabase
    .from("location_alerts")
    .select("*", { count: "exact" })
    .is("seen_at", null)
    .order("at", { ascending: false })
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load location alerts: ${error.message}`);
  return { alerts: data, total: count ?? data.length };
}

/** Requests to correct attendance that nobody has decided, oldest first. */
export async function loadCorrections(
  supabase: SupabaseClient<Database>,
): Promise<{ requests: CorrectionRow[]; total: number }> {
  const { data, count, error } = await supabase
    .from("corrections_report")
    .select("*", { count: "exact" })
    .eq("status", "Pending")
    .order("created_at")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load corrections: ${error.message}`);
  return { requests: data, total: count ?? data.length };
}

/** Certificates that workers sent and nobody has checked, oldest first. */
export async function loadWaitingCertificates(
  supabase: SupabaseClient<Database>,
): Promise<{ certificates: CertificateRow[]; total: number }> {
  const { data, count, error } = await supabase
    .from("certificates_report")
    .select("*", { count: "exact" })
    .eq("status", "Waiting")
    .order("created_at")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load certificates: ${error.message}`);
  return { certificates: data, total: count ?? data.length };
}

export type WaitingFace = FaceChangeRow & { photoLink: string | null; currentLink: string | null };
/** New faces that nobody has compared yet, oldest first, with links to both photos. */
export async function loadWaitingFaces(supabase: SupabaseClient<Database>): Promise<{ faces: WaitingFace[]; total: number }> {
  const { data, count, error } = await supabase
    .from("face_changes_report")
    .select("*", { count: "exact" })
    .eq("status", "Waiting")
    .order("created_at")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load new faces: ${error.message}`);
  const links = await signPhotos(supabase, FACE_BUCKET, data.flatMap((f) => [f.photo, f.current_photo]));
  return {
    faces: data.map((f) => ({ ...f, photoLink: links[f.photo] ?? null, currentLink: links[f.current_photo ?? ""] ?? null })),
    total: count ?? data.length,
  };
}

export type HeldClocking = HeldClockingRow & { photoLink: string | null };
/** Clockings made without internet that did not fit, which no admin has dealt with. Oldest first. */
export async function loadHeldClockings(supabase: SupabaseClient<Database>): Promise<{ clockings: HeldClocking[]; total: number }> {
  const { data, count, error } = await supabase
    .from("held_clockings_report")
    .select("*", { count: "exact" })
    .is("done_at", null)
    .order("at")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load offline clockings: ${error.message}`);
  const links = await signPhotos(supabase, FACE_BUCKET, data.map((c) => c.photo_url));
  return { clockings: data.map((c) => ({ ...c, photoLink: links[c.photo_url ?? ""] ?? null })), total: count ?? data.length };
}

/** Clock-ins at another place than the roster said, whose role nobody has confirmed. */
export async function loadRolesToConfirm(supabase: SupabaseClient<Database>): Promise<{ roles: RoleToConfirm[]; total: number }> {
  const { data, count, error } = await supabase.from("roles_to_confirm").select("*", { count: "exact" }).order("clock_in_at").limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load the roles to confirm: ${error.message}`);
  return { roles: data, total: count ?? data.length };
}

/** Leave that nobody has decided, oldest request first. */
export async function loadPendingLeave(
  supabase: SupabaseClient<Database>,
): Promise<{ requests: LeaveRow[]; total: number }> {
  const { data, count, error } = await supabase
    .from("leave_report")
    .select("*", { count: "exact" })
    .eq("status", "Pending")
    .order("created_at")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load leave requests: ${error.message}`);
  return { requests: data, total: count ?? data.length };
}

/** Leave that touches these days: approved, or still to decide. */
export const loadCalendarLeave = (supabase: SupabaseClient<Database>, from: string, to: string) =>
  fetchAll<LeaveRow>((afterId, limit) => {
    const query = supabase.from("leave_report").select("*").in("status", ["Pending", "Approved"]).lte("from_date", to).gte("to_date", from);
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });

/** All approved leave that touches these days. */
export const loadApprovedLeave = (supabase: SupabaseClient<Database>, from: string, to: string) =>
  fetchAll<LeaveRow>((afterId, limit) => {
    const query = supabase.from("leave_report").select("*").eq("status", "Approved").lte("from_date", to).gte("to_date", from);
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });

/**
 * Active workers without a record on this day, and how many there are in all. Filters go by the work
 * they are assigned to. Without `lastSeen` it only reads that day, which is enough to count them.
 */
export async function loadNotClockedIn(
  supabase: SupabaseClient<Database>,
  day: string,
  filters: ReportFilters,
  { lastSeen }: { lastSeen: boolean },
): Promise<{ workers: NotClockedIn[]; expected: number }> {
  const everything = { ...parseFilters({}), from: lastSeen ? lookBackFrom(day) : day, to: day };
  const [{ packages }, active, records, leave] = await Promise.all([
    loadPackages(),
    fetchAll<MissingWorker>((afterId, limit) => {
      const query = supabase
        .from("workers")
        .select("id, worker_code, full_name, trade, packages, sub_packages, named_employer, payout_company, created_at")
        .eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    // Any record counts, also one on a package that is not theirs.
    fetchColumns(supabase, everything, ["worker_id", "attendance_date", "shift", "package_code", "clock_in_at", "clock_out_at", "missed_clock_out"], LOOK_BACK_DAYS + 1),
    loadApprovedLeave(supabase, day, day),
  ]);
  const words = filters.search?.toLowerCase() ?? "";
  const meant = active.filter(
    (w) => leaveMatches(w, { ...filters, shifts: [] }, packages) && [w.full_name, w.worker_code, w.trade ?? ""].some((text) => text.toLowerCase().includes(words)),
  );
  return { workers: notClockedIn(meant, records, leave, day), expected: meant.length };
}

const JOB_LATE_MS = 60 * 60_000;

/** Who has been clocked in for over 12 hours, longest first, and whether the reminder job has stopped. Only for admins. */
export async function loadStillClockedIn(
  supabase: SupabaseClient<Database>,
): Promise<{ people: StillClockedIn[]; total: number; jobRanAt: string | null; jobIsLate: boolean }> {
  const [open, settings] = await Promise.all([
    supabase.from("still_clocked_in").select("*", { count: "exact" }).order("clock_in_at").limit(ALERTS_SHOWN),
    // Signed-in people cannot read this table: it also holds the keys.
    createServiceClient().from("app_settings").select("job_ran_at").single(),
  ]);
  const error = open.error ?? settings.error;
  if (error) throw new Error(`Could not load who is still clocked in: ${error.message}`);
  const jobRanAt = settings.data?.job_ran_at ?? null;
  return {
    people: open.data ?? [],
    total: open.count ?? 0,
    jobRanAt,
    jobIsLate: jobRanAt === null || Date.now() - Date.parse(jobRanAt) > JOB_LATE_MS,
  };
}

/** Reports of wrong details that no admin has closed, oldest first. */
export async function loadDetailReports(
  supabase: SupabaseClient<Database>,
): Promise<{ reports: DetailReportRow[]; total: number }> {
  const { data, count, error } = await supabase
    .from("detail_reports_report")
    .select("*", { count: "exact" })
    .is("resolved_at", null)
    .order("created_at")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load reports of wrong details: ${error.message}`);
  return { reports: data, total: count ?? data.length };
}

/** Expiry dates of active workers that are past or within the warning time, soonest first. */
export async function loadExpiring(
  supabase: SupabaseClient<Database>,
  today: string,
): Promise<{ documents: DocumentExpiry[]; total: number }> {
  const { data, count, error } = await supabase
    .from("document_expiry")
    .select("*", { count: "exact" })
    .lte("expires_on", addDays(today, WARN_DAYS))
    .order("expires_on")
    .order("worker_code")
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load expiry dates: ${error.message}`);
  return { documents: data, total: count ?? data.length };
}

/** The newest phone alerts that no admin has marked OK, shared phones first. */
export async function loadDeviceAlerts(
  supabase: SupabaseClient<Database>,
): Promise<{ alerts: DeviceAlertRow[]; total: number }> {
  const { data, count, error } = await supabase
    .from("device_alerts_report")
    .select("*", { count: "exact" })
    .is("seen_at", null)
    .order("kind", { ascending: false })
    .order("at", { ascending: false })
    .limit(ALERTS_SHOWN);
  if (error) throw new Error(`Could not load phone alerts: ${error.message}`);
  return { alerts: data, total: count ?? data.length };
}
