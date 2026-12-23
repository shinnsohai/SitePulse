import "server-only";
import { DESCRIPTOR_LENGTH } from "@/lib/face-match";
import type { AttendanceLog } from "@/lib/database.types";
import { createServiceClient, FACE_BUCKET } from "@/lib/supabase/service";

/** A record left open longer than this counts as a missed clock-out. */
export const MAX_SHIFT_HOURS = 16;

export async function getOpenRecord(workerId: string): Promise<AttendanceLog | null> {
  const since = new Date(Date.now() - MAX_SHIFT_HOURS * 3_600_000).toISOString();
  const { data, error } = await createServiceClient()
    .from("attendance_logs")
    .select("*")
    .eq("worker_id", workerId)
    .is("clock_out_at", null)
    .eq("missed_clock_out", false)
    .gt("clock_in_at", since)
    .maybeSingle();
  if (error) throw new Error(`Could not load the open record: ${error.message}`);
  return data;
}

/** Closes records left open too long, so they show up as flagged. */
export async function flagMissedClockOuts(workerId?: string) {
  const { error } = await createServiceClient().rpc("flag_missed_clock_outs", {
    p_max_hours: MAX_SHIFT_HOURS,
    ...(workerId && { p_worker_id: workerId }),
  });
  if (error) throw new Error(`Could not flag missed clock-outs: ${error.message}`);
}

export function parseDescriptor(raw: FormDataEntryValue | null): number[] | null {
  if (typeof raw !== "string" || !raw) return null;
  try {
    const value: unknown = JSON.parse(raw);
    const valid =
      Array.isArray(value) &&
      value.length === DESCRIPTOR_LENGTH &&
      value.every((n) => typeof n === "number" && Number.isFinite(n));
    return valid ? (value as number[]) : null;
  } catch {
    return null;
  }
}

/** Returns the JPEG bytes, or null if the upload is not a reasonable JPEG. */
export async function readPhoto(entry: FormDataEntryValue | null): Promise<Uint8Array | null> {
  if (!(entry instanceof File) || entry.size === 0 || entry.size > 900_000) return null;
  const bytes = new Uint8Array(await entry.arrayBuffer());
  const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
  return isJpeg ? bytes : null;
}

export async function uploadPhoto(path: string, bytes: Uint8Array, bucket = FACE_BUCKET) {
  const { error } = await createServiceClient()
    .storage.from(bucket)
    .upload(path, bytes, { contentType: "image/jpeg" });
  if (error) throw new Error(`Photo upload failed: ${error.message}`);
}

/** Best effort: a leftover photo is logged, not reported as a failed action. */
export async function removePhoto(path: string, bucket = FACE_BUCKET) {
  const { error } = await createServiceClient().storage.from(bucket).remove([path]);
  if (error) console.error(`Could not remove photo ${path}`, error);
}
