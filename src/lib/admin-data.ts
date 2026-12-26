import "server-only";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { CorrectionRow, Database, DetailReportRow, DeviceAlertRow, DocumentExpiry, LocationAlert, PpeReportRow } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { WARN_DAYS } from "@/lib/expiry";
import { fetchAll } from "@/lib/fetch-all";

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
