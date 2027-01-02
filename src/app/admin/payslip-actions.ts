"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, invalid } from "@/lib/admin-action";
import { requireMoney, requireSuperAdmin } from "@/lib/admin-auth";
import type { ReportRow } from "@/lib/claims";
import { lastDayOf, loadClaimSetup, loadReport, loadSubSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { loadSlips } from "@/lib/payslip-data";
import { createServiceClient } from "@/lib/supabase/service";
import { FIRST_MONTH } from "@/lib/timecard";

const refused = (error: { code?: string; message: string }) => fail(error, { "42501": error.message.startsWith("Only") ? error.message : "You cannot change this." });
const done = (): ActionResult => {
  revalidatePath("/admin/pay", "layout");
  revalidatePath("/worker/payslips");
  return { ok: true };
};
const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).refine((m) => m >= FIRST_MONTH, "The pay starts with December 2026.");

const showSchema = z.object({ month: monthSchema, /** How many were ready on the admin's screen. */ seen: z.number().int() });
/** Lets workers see the payslips that are ready. Those that are held can follow later. */
export async function showPayslips(input: z.input<typeof showSchema>): Promise<ActionResult> {
  const admin = await requireSuperAdmin();
  const parsed = showSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { state, slips } = await loadSlips(admin.supabase, parsed.data.month);
  if (!state) return { ok: false, error: "Approve the pay of this month first." };
  const ready = slips.filter((s) => !s.shownAt && s.holds.length === 0).map((s) => s.slip);
  if (ready.length !== parsed.data.seen) return { ok: false, error: `${ready.length} ${ready.length === 1 ? "payslip is" : "payslips are"} ready now, which is not what you saw. Refresh the page and look again.` };
  const { error } = await createServiceClient().rpc("show_payslips", { p_admin: admin.id, p_state: state.id, p_slips: ready });
  return error ? refused(error) : done();
}

const hideSchema = z.object({ state: z.uuid(), reason: z.string().trim().min(1, "Write the reason.").max(300, "The reason is too long.") });
export async function hidePayslips(input: z.input<typeof hideSchema>): Promise<ActionResult> {
  const { supabase } = await requireSuperAdmin();
  const parsed = hideSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("hide_payslips", { p_state: parsed.data.state, p_reason: parsed.data.reason });
  return error ? refused(error) : done();
}

/** Every day of these workers, with what was claimed for it and what it cost. */
export async function workerDays(month: string, ids: string[]): Promise<ActionResult<ReportRow[]>> {
  const { supabase } = await requireMoney();
  const parsed = z.object({ month: monthSchema, ids: z.array(z.uuid()).min(1).max(5000) }).safeParse({ month, ids });
  const until = parsed.success ? lastDayOf(month, sgDate(new Date())) : null;
  if (!until) return { ok: false, error: "There is nothing to show for this month yet." };
  const [setup, subs] = await Promise.all([loadClaimSetup(supabase), loadSubSetup(supabase)]);
  const wanted = new Set(ids);
  return { ok: true, data: (await loadReport(supabase, month, until, setup, subs)).filter((r) => wanted.has(r.workerId)) };
}
