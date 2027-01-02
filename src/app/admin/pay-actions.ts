"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requirePayroll } from "@/lib/admin-auth";
import { lowPay } from "@/lib/pay";
import { loadPayRules } from "@/lib/pay-data";
import { workerLowPay } from "@/lib/pay-excel";
import { type AdjustmentInput, adjustmentSchema, type CostGroupInput, costGroupSchema, type LoanInput, loanSchema, payDaySchema, type PayItemInput, payItemSchema, payReasonSchema, paySetSchema, type PaySetInput, type WorkerPayRow, workerPayRowSchema } from "@/lib/pay-schema";

// The database checks who may change what, and writes it to the logs.
type DbError = { code?: string; message: string };
const refused = (error: DbError) =>
  fail(error, { "42501": error.code === "42501" && error.message.startsWith("Only") ? error.message : "You cannot change this.", "23505": "This name or day is already used. Choose another.", "23503": "Something chosen here was deleted. Refresh the page." });
const WHY = { ok: false as const, error: "Something looks lower than MOM's minimum. Write the reason to save it anyway." };
const done = () => {
  revalidatePath("/admin/pay", "layout");
  revalidatePath("/admin/money", "layout");
};

/** Saves pay items and whole rule sets, from this day on: all of it, or nothing. */
export async function savePayRules(input: { items: PayItemInput[]; sets: PaySetInput[]; from: string; reason: string }): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = z.object({ items: z.array(payItemSchema).max(100), sets: z.array(paySetSchema).max(100), from: payDaySchema, reason: payReasonSchema }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { items, sets, from, reason } = parsed.data;
  if (!reason && sets.some((s) => lowPay(s).length > 0)) return WHY;
  const { error } = await supabase.rpc("save_pay_rules", { p_items: items, p_sets: sets, p_from: from, p_reason: reason });
  if (error) return refused(error);
  done();
  return { ok: true };
}

export async function setPayRulesActive(setId: string, active: boolean): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(setId).success) return UNKNOWN;
  const { error } = await supabase.rpc("set_pay_rules_active", { p_set: setId, p_active: active });
  if (error) return refused(error);
  done();
  return { ok: true };
}

/** A whole set that nobody is on, or only what starts on a later day. */
export async function deletePayRules(setId: string, from?: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(setId).success || (from !== undefined && !payDaySchema.safeParse(from).success)) return UNKNOWN;
  const { error } = await supabase.rpc("delete_pay_rules", { p_set: setId, ...(from && { p_from: from }) });
  if (error) return refused(error);
  done();
  return { ok: true };
}

export async function deletePayItem(itemId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(itemId).success) return UNKNOWN;
  const { error } = await supabase.rpc("delete_pay_item", { p_item: itemId });
  if (error) return refused(error);
  done();
  return { ok: true };
}

/** Saves the pay and the start of the leave of one or many workers: everyone, or nobody. */
export async function saveWorkerPay(rows: WorkerPayRow[], why: string): Promise<ActionResult<string>> {
  const { supabase } = await requirePayroll();
  const parsed = z.object({ rows: z.array(workerPayRowSchema).min(1, "There is nothing to save.").max(2000), reason: payReasonSchema }).safeParse({ rows, reason: why });
  if (!parsed.success) return invalid(parsed.error);
  const { reason } = parsed.data;
  if (!reason) {
    const { sets } = await loadPayRules(supabase);
    if (parsed.data.rows.some((r) => r.pay && workerLowPay(r.pay, sets).length > 0)) return WHY;
  }
  const { data, error } = await supabase.rpc("save_worker_pay", { p_rows: parsed.data.rows, p_reason: reason });
  if (error) return refused(error);
  done();
  revalidatePath("/admin/leave");
  return { ok: true, data: data === 0 ? "Nothing changed" : `Saved for ${data} ${data === 1 ? "worker" : "workers"}` };
}

export async function deleteWorkerPay(payId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(payId).success) return UNKNOWN;
  const { error } = await supabase.rpc("delete_worker_pay", { p_id: payId });
  if (error) return refused(error);
  done();
  return { ok: true };
}

/** Moves the rest day of one week. Without `to` it goes back to its own day. */
export async function swapRestDay(workerIds: string[], from: string, to: string | null): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = z.object({ workers: z.array(z.uuid()).min(1, "Tick at least one worker.").max(2000), from: payDaySchema, to: payDaySchema.nullable() }).safeParse({ workers: workerIds, from, to });
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("swap_rest_day", { p_workers: parsed.data.workers, p_from: parsed.data.from, ...(parsed.data.to && { p_to: parsed.data.to }) });
  if (error) return fail(error, { "42501": "You cannot change this.", "23505": "One of these workers already has another rest day moved to that day." });
  done();
  return { ok: true };
}

const MONTH = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/);
type Saved = { error: (DbError & object) | null };
function result({ error }: Saved): ActionResult {
  if (error) return fail(error, { "42501": error.message.startsWith("Only") ? error.message : "You cannot change this.", "23505": "This is already entered for the month. Change that one.", "23514": "This amount or reason cannot be saved. Check it.", "23503": "Something chosen here was deleted. Refresh the page." });
  done();
  return { ok: true };
}

/** What workers of one kind cost the company, from a day on. */
export async function saveCostGroup(input: CostGroupInput): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = costGroupSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { id: group, name, from, items } = parsed.data;
  const { error } = await supabase.rpc("save_cost_group", { p_id: group, p_name: name, p_from: from, p_items: items });
  if (error) return refused(error);
  done();
  return { ok: true };
}

export async function deleteCostGroup(groupId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  return id.safeParse(groupId).success ? result(await supabase.rpc("delete_cost_group", { p_id: groupId })) : UNKNOWN;
}

/** What is added or taken off in one month only. */
export async function saveAdjustment(input: AdjustmentInput): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = adjustmentSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const a = parsed.data;
  return result(await supabase.rpc("save_pay_adjustment", { p_id: a.id, p_worker: a.worker, p_month: a.month, p_kind: a.kind, p_amount: a.amount, p_reason: a.reason || null }));
}

export async function deleteAdjustment(adjustmentId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  return id.safeParse(adjustmentId).success ? result(await supabase.rpc("delete_pay_adjustment", { p_id: adjustmentId })) : UNKNOWN;
}

export async function saveLoan(input: LoanInput): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = loanSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const l = parsed.data;
  return result(await supabase.rpc("save_pay_loan", { p_worker: l.worker, p_amount: l.amount, p_monthly: l.monthly, p_from: l.from, p_reason: l.reason }));
}

/** From this month on nothing more is taken off. Without a month, it goes on again. */
export async function endLoan(loanId: string, month: string | null): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  if (!id.safeParse(loanId).success || (month !== null && !MONTH.safeParse(month).success)) return UNKNOWN;
  return result(await supabase.rpc("end_pay_loan", { p_id: loanId, p_month: month && `${month}-01` }));
}

export async function deleteLoan(loanId: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  return id.safeParse(loanId).success ? result(await supabase.rpc("delete_pay_loan", { p_id: loanId })) : UNKNOWN;
}

/** The last day that a worker has the job. Empty takes it away. */
export async function setLastDay(workerId: string, day: string): Promise<ActionResult> {
  const { supabase } = await requirePayroll();
  const parsed = z.object({ worker: z.uuid(), day: payDaySchema.nullable() }).safeParse({ worker: workerId, day: day || null });
  if (!parsed.success) return invalid(parsed.error);
  return result(await supabase.rpc("set_last_day", { p_worker: parsed.data.worker, p_day: parsed.data.day }));
}
