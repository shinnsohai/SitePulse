"use server";

import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { after } from "next/server";
import { z } from "zod";
import type { ActionResult } from "@/lib/action-result";
import { fail, id, invalid, UNKNOWN } from "@/lib/admin-action";
import { requireAdmin } from "@/lib/admin-auth";
import { sendRosterNews } from "@/lib/push";
import { briefingSchema, rosterNoteSchema, rosterPlaceSchema } from "@/lib/validation";

// The database checks the day, the company of each worker, and what may be chosen.
type DbError = { code?: string; message: string };
const refused = (error: DbError) => fail(error, { "23505": "This worker already has this place on this day.", "23503": "Something chosen here was deleted. Refresh the page." });
const day = z.iso.date();
const workers = z.array(z.uuid()).min(1, "Choose at least one worker.").max(2000);

const args = (p: z.infer<typeof rosterPlaceSchema>) => ({
  p_shift: p.shift,
  p_package: p.package_id,
  p_contact: p.contact,
  p_note: p.note,
  ...(p.sub_package_id && { p_sub_package: p.sub_package_id }),
  ...(p.role_id && { p_role: p.role_id }),
});

/** `second` keeps the places that they already have on this day. */
export async function assignRoster(onDay: string, workerIds: string[], place: Record<string, string>, second: boolean): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const who = workers.safeParse(workerIds);
  if (!who.success) return invalid(who.error);
  const parsed = rosterPlaceSchema.safeParse(place);
  if (!parsed.success) return invalid(parsed.error);
  if (!day.safeParse(onDay).success) return UNKNOWN;
  const { error } = await supabase.rpc("assign_roster", { p_day: onDay, p_workers: who.data, p_replace: !second, ...args(parsed.data) });
  if (error) return refused(error);
  revalidatePath("/admin/roster");
  return { ok: true };
}

export async function editRoster(placeId: string, place: Record<string, string>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(placeId).success) return UNKNOWN;
  const parsed = rosterPlaceSchema.safeParse(place);
  if (!parsed.success) return invalid(parsed.error);
  const { error } = await supabase.rpc("edit_roster", { p_id: placeId, ...args(parsed.data) });
  if (error) return refused(error);
  revalidatePath("/admin/roster");
  return { ok: true };
}

export async function removeRoster(placeIds: string[]): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  const parsed = z.array(z.uuid()).min(1).max(4000).safeParse(placeIds);
  if (!parsed.success) return UNKNOWN;
  const { error } = await supabase.rpc("remove_roster", { p_ids: parsed.data });
  if (error) return refused(error);
  revalidatePath("/admin/roster");
  return { ok: true };
}

/** Each pair is a day to copy and the day that gets it. */
export async function copyRoster(pairs: { from: string; to: string }[]): Promise<ActionResult<string>> {
  const { supabase } = await requireAdmin();
  const parsed = z.array(z.object({ from: day, to: day })).min(1, "Every day of this week is over.").max(7).safeParse(pairs);
  if (!parsed.success) return invalid(parsed.error);
  const sum = { copied: 0, on_leave: 0, kept: 0, left_out: 0 };
  for (const { from, to } of parsed.data) {
    const { data, error } = await supabase.rpc("copy_roster", { p_from: from, p_to: to });
    if (error) {
      revalidatePath("/admin/roster");
      return refused(error);
    }
    for (const key of Object.keys(sum) as (keyof typeof sum)[]) sum[key] += data[0]?.[key] ?? 0;
  }
  revalidatePath("/admin/roster");
  const skipped = [
    sum.on_leave > 0 && `${sum.on_leave} on leave`,
    sum.kept > 0 && `${sum.kept} with a place already`,
    sum.left_out > 0 && `${sum.left_out} switched off, or whose package is`,
  ].filter(Boolean);
  return { ok: true, data: `${sum.copied} copied.${skipped.length ? ` Not copied: ${skipped.join("; ")}.` : ""}` };
}

/** Workers whose day is new or changed are told. The rest hear nothing. */
export async function publishRoster(days: string[]): Promise<ActionResult<string>> {
  const { supabase } = await requireAdmin();
  const parsed = z.array(day).min(1).max(7).safeParse(days);
  if (!parsed.success) return UNKNOWN;
  const { data, error } = await supabase.rpc("publish_roster", { p_days: parsed.data });
  if (error) return refused(error);
  revalidatePath("/admin/roster");
  if (data.length > 0) {
    const origin = `https://${(await headers()).get("host")}`;
    // They see it in the app in any case, so a phone that cannot be reached is no reason to report a failure.
    after(() => sendRosterNews(data, origin).catch((e) => console.error("Could not send the roster messages", e)));
  }
  const told = new Set(data.map((d) => d.worker_id)).size;
  return { ok: true, data: told === 0 ? "Nothing was new, so nobody was told." : `Published for ${told} ${told === 1 ? "worker" : "workers"}.` };
}

export async function savePackageBriefing(packageId: string, values: Record<string, string>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(packageId).success) return UNKNOWN;
  const parsed = briefingSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const { error } = await supabase.rpc("save_package_briefing", {
    p_package: packageId, p_place: v.place, p_contact: v.contact, p_precautions: v.precautions,
    p_precautions_bn: v.precautions_bn, p_precautions_ta: v.precautions_ta, p_precautions_zh: v.precautions_zh,
  });
  if (error) return refused(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}

/** An empty note takes it away. */
export async function saveRosterNote(onDay: string, packageId: string, values: Record<string, string>): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(packageId).success || !day.safeParse(onDay).success) return UNKNOWN;
  const parsed = rosterNoteSchema.safeParse(values);
  if (!parsed.success) return invalid(parsed.error);
  const v = parsed.data;
  const { error } = await supabase.rpc("save_roster_note", { p_day: onDay, p_package: packageId, p_note: v.note, p_note_bn: v.note_bn, p_note_ta: v.note_ta, p_note_zh: v.note_zh });
  if (error) return refused(error);
  revalidatePath("/admin/roster");
  return { ok: true };
}

/** What someone did who clocked in somewhere else than the roster said. */
export async function confirmRole(logId: string, roleId: string): Promise<ActionResult> {
  const { supabase } = await requireAdmin();
  if (!id.safeParse(logId).success) return UNKNOWN;
  if (!id.safeParse(roleId).success) return { ok: false, error: "Choose the role." };
  const { error } = await supabase.rpc("confirm_role", { p_log: logId, p_role: roleId });
  if (error) return refused(error);
  revalidatePath("/admin", "layout");
  return { ok: true };
}
