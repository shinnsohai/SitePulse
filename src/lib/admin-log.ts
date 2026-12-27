import "server-only";
import type { LogFilters } from "@/lib/admin-logs";
import { actionsOf } from "@/lib/admin-logs";
import type { requireAdmin } from "@/lib/admin-auth";
import type { AdminLog, AdminLogChange } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { createServiceClient } from "@/lib/supabase/service";

/**
 * Writes down what the database cannot see by itself: signing in, exports and admin accounts.
 * Every other change is written down by migration 021. Returns whether it was kept.
 */
export async function logEvent(adminId: string, action: string, about?: string, changes?: AdminLogChange[]): Promise<boolean> {
  const { error } = await createServiceClient().rpc("log_admin_event", {
    p_admin: adminId, p_action: action, ...(about && { p_about: about }), ...(changes?.length && { p_changes: changes }),
  });
  if (error) console.error("Could not write the log", action, error);
  return !error;
}

export async function logFailedSignIn(email: string) {
  const { error } = await createServiceClient().rpc("log_failed_sign_in", { p_email: email.slice(0, 320) });
  if (error) console.error("Could not write the log", "sign_in.failed", error);
}

type Client = Awaited<ReturnType<typeof requireAdmin>>["supabase"];
/** Newest first, starting before the given entry. */
export async function fetchLogs(supabase: Client, f: LogFilters, limit: number, before?: number): Promise<AdminLog[]> {
  let query = supabase.from("admin_logs").select("id, at, admin_name, automatic, action, items, times");
  if (before) query = query.lt("id", before);
  if (f.from) query = query.gte("at", `${f.from}T00:00:00+08:00`);
  if (f.to) query = query.lt("at", `${addDays(f.to, 1)}T00:00:00+08:00`);
  if (f.admins.length > 0) query = query.in("admin_id", f.admins);
  if (f.types.length > 0) query = query.in("action", actionsOf(f.types));
  if (f.people) query = query.ilike("people", `%${f.people}%`);
  if (f.hideAutomatic) query = query.eq("automatic", false);
  const { data, error } = await query.order("id", { ascending: false }).limit(limit);
  if (error) throw new Error(`Could not load the logs: ${error.message}`);
  return data;
}
