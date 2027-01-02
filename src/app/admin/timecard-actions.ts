"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requireAdmin, requireSuperAdmin } from "@/lib/admin-auth";
import { createSessionClient } from "@/lib/supabase/server";
import { tellWorker } from "@/lib/attendance-news";
import { correctionTimes } from "@/lib/corrections";
import type { SheetCard } from "@/lib/timecard";
import { loadSheets } from "@/lib/timecards";
import { clockOutRuleSchema, earlyClosingSchema, holidaySchema, mealBreakSchema, monthSchema, reasonSchema, seenSchema } from "@/lib/validation";

type DbError = { code?: string; message: string } | null;

/** The database words its refusals for people. */
function done(error: DbError, messages: Record<string, string> = {}): ActionResult {
  if (error?.code === "P0001") return { ok: false, error: error.message };
  if (error) return fail(error, messages);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** Accepted, the day counts from the start time. Otherwise it counts from the real clock-in. */
export async function decideLate(logIds: string[], accept: boolean, reason: string): Promise<ActionResult> {
  await requireAdmin();
  const parsed = z.object({ logIds: z.array(id).min(1).max(100), reason: z.string().trim().max(300, "The reason is too long.") }).safeParse({ logIds, reason });
  if (!parsed.success) return invalid(parsed.error);
  const supabase = await createSessionClient(randomUUID());
  const results = await Promise.all(
    parsed.data.logIds.map((p_log) => supabase.rpc("decide_late", { p_log, p_accept: accept, p_reason: parsed.data.reason })),
  );
  return done(results.find((r) => r.error)?.error ?? null);
}

export async function adjustTimecard(workerId: string, day: string, hours: string, reason: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z
    .object({
      workerId: id,
      day: z.iso.date("Choose a day."),
      hours: z.coerce.number("Enter the hours, such as 1.5 or -2.").min(-24, "Enter 24 hours or less.").max(24, "Enter 24 hours or less.")
        .refine((h) => Number.isInteger(h * 4), "Use quarter hours, such as 1.25 or -0.5."),
      reason: reasonSchema,
    })
    .safeParse({ workerId, day, hours: hours.trim() === "" ? NaN : hours, reason });
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("adjust_timecard", {
    p_worker: parsed.data.workerId, p_day: parsed.data.day, p_hours: parsed.data.hours, p_reason: parsed.data.reason,
  });
  return done(error);
}

/** Marks days without work as a course or downtime, or takes the marks away. */
export async function markDays(workerIds: string[], from: string, to: string, kind: "Course" | "Downtime" | null, note: string): Promise<ActionResult<string>> {
  const { supabase } = await requireAdmin();
  const parsed = z
    .object({ workers: z.array(id).min(1).max(2000), from: z.iso.date("Choose the first day."), to: z.iso.date("Choose the last day."), kind: z.enum(["Course", "Downtime"]).nullable(), note: z.string().trim().max(300, "The note is too long.") })
    .refine((v) => v.to >= v.from, "The last day cannot be before the first.")
    .safeParse({ workers: workerIds, from, to: to || from, kind, note });
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const { data, error } = await supabase.rpc("mark_days", { p_workers: v.workers, p_from: v.from, p_to: v.to, p_kind: v.kind, p_note: v.note || null });
  if (error) return done(error) as { ok: false; error: string };
  done(null);
  return { ok: true, data: data === 0 ? (v.kind ? "Nothing to mark: they worked on these days, or the days are marked already" : "There was no mark on these days") : `${data} ${data === 1 ? "day" : "days"} ${v.kind ? "marked" : "no longer marked"}` };
}

/** Puts the times of a record right without waiting for the worker to ask. */
export async function correctTimes(logId: string, from: string, to: string, reason: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ logId: id, reason: reasonSchema }).safeParse({ logId, reason });
  if (!parsed.success) return invalid(parsed.error);
  const { data: log, error: loadError } = await supabase
    .from("attendance_logs").select("worker_id, attendance_date, shift, clock_in_at, clock_out_at").eq("id", parsed.data.logId).maybeSingle();
  if (loadError) return fail(loadError);
  if (!log) return UNKNOWN;
  const times = correctionTimes({
    date: log.attendance_date, shift: log.shift, from, to, originalIn: log.clock_in_at, originalOut: log.clock_out_at,
  });
  if (!times) return { ok: false, error: "Enter the start and the finish." };
  const { error } = await supabase.rpc("correct_times", { p_log: parsed.data.logId, p_in: times.inAt, p_out: times.outAt, p_reason: parsed.data.reason });
  if (!error) await tellWorker(log.worker_id, log.attendance_date);
  return done(error);
}

export async function signOnBehalf(workerId: string, seen: Record<string, string>, reason: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ workerId: id, seen: seenSchema, reason: reasonSchema }).safeParse({ workerId, seen, reason });
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("sign_timecard_on_behalf", { p_worker: parsed.data.workerId, p_seen: parsed.data.seen, p_reason: parsed.data.reason });
  return done(error);
}

/** Approves all of them, or none if one has changed. */
export async function approveTimecards(month: string, seen: Record<string, string>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ month: monthSchema, seen: seenSchema }).safeParse({ month, seen });
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("approve_timecards", { p_month: `${parsed.data.month}-01`, p_seen: parsed.data.seen });
  return done(error);
}

export async function reopenTimecard(workerId: string, month: string, reason: string): Promise<ActionResult> {
  const { supabase } = await requireSuperAdmin();
  const parsed = z.object({ workerId: id, month: monthSchema, reason: reasonSchema }).safeParse({ workerId, month, reason });
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("reopen_timecard", { p_worker: parsed.data.workerId, p_month: `${parsed.data.month}-01`, p_reason: parsed.data.reason });
  return done(error);
}

const left = (n: number, what: string): ActionResult => ({
  ok: false,
  error: `The hours of ${n} ${n === 1 ? what : `${what}s`} changed while you looked, so ${n === 1 ? "it is" : "they are"} not marked. Look again.`,
});

/** Marks days as reviewed. Those whose hours changed since they were shown are left out, and the answer says so. */
export async function reviewDays(seen: Record<string, Record<string, string>>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.record(id, seenSchema).refine((s) => Object.keys(s).length > 0, "Choose at least one.").safeParse(seen);
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await supabase.rpc("review_timecard_days", { p_seen: parsed.data });
  const result = done(error);
  return result.ok && data ? left(data, "day") : result;
}

/** The same for every finished day in these workers' months. */
export async function reviewMonths(month: string, seen: Record<string, string>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ month: monthSchema, seen: seenSchema }).safeParse({ month, seen });
  if (!parsed.success) return invalid(parsed.error);
  const { data, error } = await supabase.rpc("review_timecard_months", { p_month: `${parsed.data.month}-01`, p_seen: parsed.data.seen });
  const result = done(error);
  return result.ok && data ? left(data, "worker") : result;
}

export async function undoReview(workerId: string, day: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ workerId: id, day: z.iso.date() }).safeParse({ workerId, day });
  if (!parsed.success) return UNKNOWN;
  const { error } = await supabase.rpc("undo_timecard_review", { p_worker: parsed.data.workerId, p_day: parsed.data.day });
  return done(error);
}

/** Lets these workers sign and be approved before the month ends. All of them, or none. */
export async function closeEarly(workerIds: string[], input: z.input<typeof earlyClosingSchema>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ workerIds: z.array(id).min(1).max(200), input: earlyClosingSchema }).safeParse({ workerIds, input });
  if (!parsed.success) return invalid(parsed.error);
  const { last_day, kind, note } = parsed.data.input;
  const { error } = await supabase.rpc("close_timecards_early", { p_workers: parsed.data.workerIds, p_last_day: last_day, p_kind: kind, p_note: note });
  return done(error);
}

export async function cancelEarlyClosing(workerId: string, month: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ workerId: id, month: monthSchema }).safeParse({ workerId, month });
  if (!parsed.success) return UNKNOWN;
  const { error } = await supabase.rpc("cancel_early_closing", { p_worker: parsed.data.workerId, p_month: `${parsed.data.month}-01` });
  return done(error);
}

/** What the browser needs to draw the sheets and make the files. */
export async function loadTimecardSheets(month: string, workerIds: string[]): Promise<ActionResult<SheetCard[]>> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ month: monthSchema, workerIds: z.array(id).min(1).max(50) }).safeParse({ month, workerIds });
  if (!parsed.success) return invalid(parsed.error);
  try {
    return { ok: true, data: await loadSheets(supabase, parsed.data.month, parsed.data.workerIds) };
  } catch (e) {
    console.error("loadTimecardSheets failed", e);
    return { ok: false, error: "Could not load the timecards. Try again." };
  }
}

// ----------------------------------------------------------------------- rules

export async function saveMealBreak(input: z.input<typeof mealBreakSchema>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = mealBreakSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("set_meal_break", { p_from: parsed.data.from, p_hours: parsed.data.hours, p_over: parsed.data.over });
  return done(error);
}

/** For the ticked workers, or for everyone. */
export async function saveClockOutRule(input: z.input<typeof clockOutRuleSchema>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = clockOutRuleSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("set_clock_out_rule", { p_workers: parsed.data.workers, p_from: parsed.data.from, p_minutes: parsed.data.minutes });
  return done(error);
}

export async function addHoliday(input: z.input<typeof holidaySchema>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = holidaySchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.from("public_holidays").insert(parsed.data);
  return done(error, { "23505": "This day is already in the list." });
}

export async function removeHoliday(day: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.iso.date().safeParse(day);
  if (!parsed.success) return UNKNOWN;
  const { error } = await supabase.from("public_holidays").delete().eq("day", parsed.data);
  return done(error);
}
