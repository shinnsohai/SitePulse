"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requireAdmin } from "@/lib/admin-auth";
import { tellWorker } from "@/lib/attendance-news";
import { correctionTimes } from "@/lib/corrections";
import { reasonSchema } from "@/lib/validation";

// The database checks who may change what, keeps the trail, and words its refusals for people.

const recordSchema = z.object({
  /** Empty for a new record. */
  log: id.nullable(),
  worker: z.uuid("Choose the worker."),
  day: z.iso.date("Choose a day."),
  shift: z.enum(["Day", "Night"]),
  package_id: z.uuid("Choose the package."),
  sub_package_id: z.uuid("Choose the area."),
  from: z.string().regex(/^\d{2}:\d{2}$/, "Enter the start."),
  /** Empty while the worker is still at work, or when nobody knows. */
  to: z.string().regex(/^(\d{2}:\d{2})?$/, "Enter the finish."),
  reason: reasonSchema,
  /** The times of the record when the form was opened. */
  seen: z.object({ in: z.string(), out: z.string().nullable() }).nullable(),
});
export type RecordInput = z.input<typeof recordSchema>;

export async function saveRecord(input: RecordInput): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = recordSchema.safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const r = parsed.data;
  const times = correctionTimes({ date: r.day, shift: r.shift, from: r.from, to: r.to || r.from, originalIn: r.seen?.in, originalOut: r.seen?.out });
  if (!times) return { ok: false, error: "Enter the start and the finish." };
  const { error } = await supabase.rpc("save_attendance", {
    p_log: r.log, p_worker: r.worker, p_day: r.day, p_shift: r.shift, p_package: r.package_id, p_sub_package: r.sub_package_id,
    p_in: times.inAt, p_out: r.to ? times.outAt : null, p_reason: r.reason, p_seen_in: r.seen?.in ?? null, p_seen_out: r.seen?.out ?? null,
  });
  if (error) return fail(error);
  await tellWorker(r.worker, r.day);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** It leaves every list and report, and stays under Changes, where it can be brought back. */
export async function deleteRecord(input: { log: string; worker: string; day: string; reason: string; seen: { in: string; out: string | null } }): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ log: id, worker: id, day: z.iso.date(), reason: reasonSchema, seen: z.object({ in: z.string(), out: z.string().nullable() }) }).safeParse(input);
  if (!parsed.success) return invalid(parsed.error);
  const { log, worker, day, reason, seen } = parsed.data;
  const { error } = await supabase.rpc("delete_attendance", { p_log: log, p_reason: reason, p_seen_in: seen.in, p_seen_out: seen.out });
  if (error) return fail(error);
  await tellWorker(worker, day);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export async function bringBackRecord(changeId: string, reason: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.object({ changeId: id, reason: reasonSchema }).safeParse({ changeId, reason });
  if (!parsed.success) return invalid(parsed.error);
  const { data: change, error: loadError } = await supabase.from("attendance_changes_report").select("worker_id, day").eq("id", parsed.data.changeId).maybeSingle();
  if (loadError) return fail(loadError);
  if (!change) return UNKNOWN;
  const { error } = await supabase.rpc("bring_back_attendance", { p_change: parsed.data.changeId, p_reason: parsed.data.reason });
  if (error) return fail(error);
  await tellWorker(change.worker_id, change.day);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

export type FoundWorker = { id: string; worker_code: string; full_name: string; trade: string | null };
/** By a part of the name or Worker ID, also those who have left. */
export async function findWorkers(text: string): Promise<FoundWorker[]> {
  const { supabase } = await requireAdmin();
  // These characters are syntax or wildcards in a PostgREST filter.
  const q = String(text).replace(/[,()"\\%*_:]/g, " ").trim().slice(0, 60);
  if (q.length < 2) return [];
  const { data, error } = await supabase.from("workers").select("id, worker_code, full_name, trade").or(`full_name.ilike.*${q}*,worker_code.ilike.*${q}*`).order("full_name").limit(8);
  if (error) throw new Error(`Could not search for workers: ${error.message}`);
  return data;
}
