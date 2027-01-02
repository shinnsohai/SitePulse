"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, invalid, UNKNOWN } from "@/lib/admin-action";
import { requireMoney, requireSuperAdmin } from "@/lib/admin-auth";
import { claimTotal } from "@/lib/claim-sheets";
import { lastDayOf, loadClaims, loadClaimSetup, loadLive, loadMonthlyPay, loadSubMonth, loadSubSetup } from "@/lib/claims-data";
import { sgDate } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import { keptRows } from "@/lib/month-states";
import { monthSum } from "@/lib/monthly-pay";
import { officeSheets } from "@/lib/office-excel";
import { loadOffice } from "@/lib/office-data";
import { money } from "@/lib/pay";
import { number } from "@/lib/pay-schema";
import type { Sheets } from "@/lib/pay-excel";
import { createServiceClient } from "@/lib/supabase/service";
import { FIRST_MONTH } from "@/lib/timecard";

// The database checks who may do what, and writes it to the logs.
const refused = (error: { code?: string; message: string }) =>
  fail(error, { "42501": error.message.startsWith("Only") ? error.message : "You cannot change this.", "23503": "Something chosen here was deleted. Refresh the page." });
const done = (): ActionResult => {
  for (const path of ["/admin/money", "/admin/claims", "/admin/pay"]) revalidatePath(path, "layout");
  return { ok: true };
};
const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/).refine((m) => m >= FIRST_MONTH, "The money starts with December 2026.");
const noteSchema = z.string().trim().max(300, "The note is too long.").transform((s) => s || null);

const keepSchema = z.object({ kind: z.enum(["claim", "pay", "sub"]), ref: z.uuid().nullable(), month: monthSchema, seen: z.number(), note: noteSchema }).refine((k) => (k.kind === "pay") === (k.ref === null));
/** Submits a claim, or approves the pay or a subcontractor. `seen` is the amount on the admin's screen. */
export async function keepMonth(input: z.input<typeof keepSchema>): Promise<ActionResult> {
  const admin = await requireMoney();
  const parsed = keepSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { kind, ref, month, seen, note } = parsed.data;
  if (kind !== "claim" && !admin.isSuper) return { ok: false, error: "Only a Super Admin can approve this." };
  const until = lastDayOf(month, sgDate(new Date()));
  if (until !== monthDays(month).at(-1)) return { ok: false, error: "This month is not over yet." };
  const db = admin.supabase;
  const [setup, subs] = await Promise.all([loadClaimSetup(db), loadSubSetup(db)]);
  // The figures come from here and never from the browser.
  const [rows, made, pay] = await Promise.all([
    loadLive(db, month, until, setup, subs),
    kind === "claim" ? loadClaims(db, month, until, setup) : kind === "sub" ? loadSubMonth(db, month, until, subs) : null,
    kind === "pay" ? loadMonthlyPay(db, month, until) : null,
  ]);
  const sheet = made?.find((c) => c.id === ref);
  if (made && !sheet) return UNKNOWN;
  const amount = sheet ? claimTotal(sheet.items) : monthSum(pay!.rows).gross;
  if (Math.abs(amount - seen) > 0.004) return { ok: false, error: `The amount has changed to ${money(amount)} since you opened this page. Refresh it and look again.` };
  if (amount <= 0) return { ok: false, error: "There is no amount in this month." };
  const state = { kind, sheet_id: kind === "claim" ? ref : null, company_id: kind === "sub" ? ref : null, amount: null, certified: null };
  const { error } = await createServiceClient().rpc("keep_month", {
    p_admin: admin.id, p_kind: kind, p_month: `${month}-01`, p_ref: ref, p_amount: amount, p_note: note, p_sheet: sheet ?? null, p_rows: keptRows(rows, state), p_pay: pay?.rows ?? null,
  });
  return error ? refused(error) : done();
}

const moveSchema = z.discriminatedUnion("status", [
  z.object({ id: z.uuid(), status: z.literal("Certified"), amount: number("the certified amount", 0, 100_000_000), note: noteSchema }),
  z.object({ id: z.uuid(), status: z.literal("Paid"), day: z.iso.date("Choose the day that it was paid."), note: noteSchema }),
]);
/** What the client certified, or the day that it was paid. */
export async function moveMonth(input: z.input<typeof moveSchema>): Promise<ActionResult> {
  const { supabase } = await requireMoney();
  const parsed = moveSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const m = parsed.data;
  const { error } = await supabase.rpc("move_month", { p_id: m.id, p_status: m.status, p_amount: m.status === "Certified" ? m.amount : null, p_paid_on: m.status === "Paid" ? m.day : null, p_note: m.note });
  return error ? refused(error) : done();
}

const undoSchema = z.object({ id: z.uuid(), status: z.enum(["Submitted", "Certified", "Approved", "Paid"]), reason: z.string().trim().min(1, "Write the reason.").max(300, "The reason is too long.") });
/** One step back. From the first step back to the draft, the figures follow the timecards again. */
export async function undoMonth(input: z.input<typeof undoSchema>): Promise<ActionResult> {
  const { supabase } = await requireSuperAdmin();
  const parsed = undoSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("undo_month", { p_id: parsed.data.id, p_status: parsed.data.status, p_reason: parsed.data.reason });
  return error ? refused(error) : done();
}

/** The Excel file for the office: one row for each worker. */
export async function officeFile(month: string): Promise<ActionResult<Sheets>> {
  const { supabase } = await requireMoney();
  const parsed = monthSchema.safeParse(month);
  const until = parsed.success ? lastDayOf(month, sgDate(new Date())) : null;
  if (!until) return { ok: false, error: "There is nothing to show for this month yet." };
  return { ok: true, data: officeSheets(await loadOffice(supabase, month, until)) };
}
