"use server";

import { randomUUID } from "node:crypto";
import { compare } from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { revalidatePath } from "next/cache";
import type { ActionResult } from "@/lib/action-result";
import {
  flagMissedClockOuts,
  getOpenRecord,
  parseDescriptor,
  readPhoto,
  readPhotos,
  removePhoto,
  removePhotos,
  uploadPhoto,
  uploadPhotos,
} from "@/lib/attendance";
import { decideClock, type FlagReason } from "@/lib/clock-decision";
import type { AttendanceStatus, Shift } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { identifyDevice, recordDevice } from "@/lib/device";
import { createServiceClient, PPE_BUCKET } from "@/lib/supabase/service";
import { damageNoteSchema, workerPpeSchema } from "@/lib/validation";
import { endWorkerSession, getWorker, startWorkerSession } from "@/lib/worker-session";

const SIGNED_OUT = "You have been signed out. Please sign in again.";
const TRY_AGAIN = "Could not save. Check your connection and try again.";

// Compared against when the ID is unknown, so both cases take equally long.
const DUMMY_HASH = "$2b$10$m72tsWu66j.VPD8kakEfFe3jOQaLeOJwi7K.6Wj9.idHO4hvSfVOW";

export async function loginWorker(_: string | null, form: FormData): Promise<string | null> {
  const code = String(form.get("code") ?? "").trim().toUpperCase();
  const pin = String(form.get("pin") ?? "");
  if (!code || !pin) return "Enter your Worker ID and PIN.";
  if (code.length > 40 || pin.length > 72) return "Wrong Worker ID or PIN.";

  const db = createServiceClient();
  const { data, error } = await db.rpc("claim_login_attempt", { p_worker_code: code });
  if (error) {
    console.error("claim_login_attempt failed", error);
    return "Sign-in is not available right now. Try again.";
  }
  const attempt = data[0];
  if (attempt?.is_locked) return "Too many wrong PINs. Wait 15 minutes or ask your supervisor.";

  const matches = await compare(pin, attempt?.pass_hash ?? DUMMY_HASH);
  if (!attempt || !matches) return "Wrong Worker ID or PIN.";

  await db
    .from("workers")
    .update({ failed_attempts: 0, locked_until: null })
    .eq("id", attempt.worker_id);
  await startWorkerSession(attempt.worker_id);
  await recordDevice(attempt.worker_id, await identifyDevice(form.get("device")));
  redirect("/worker");
}

export async function logoutWorker() {
  await endWorkerSession();
  redirect("/worker/login");
}

export async function enrollFace(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  if (worker.face_descriptor) return { ok: false, error: "Your face is already enrolled." };

  const descriptor = parseDescriptor(form.get("descriptor"));
  const photo = await readPhoto(form.get("photo"));
  if (!descriptor || !photo) return { ok: false, error: "The photo was not clear. Try again." };

  try {
    // A path of its own, so a second phone enrolling the same worker at the same
    // moment cannot replace the photo that belongs to the saved face.
    const path = `${worker.id}/reference_${randomUUID()}.jpg`;
    await uploadPhoto(path, photo);
    const { data, error } = await createServiceClient()
      .from("workers")
      .update({
        face_descriptor: descriptor,
        face_reference_url: path,
        enrolled_at: new Date().toISOString(),
      })
      .eq("id", worker.id)
      .is("face_descriptor", null)
      .select("id");
    if (error || data.length === 0) {
      await removePhoto(path);
      if (error) throw new Error(error.message);
      return { ok: false, error: "Your face is already enrolled." };
    }
    return { ok: true };
  } catch (e) {
    console.error("enrollFace failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}

export type Receipt = {
  type: "in" | "out";
  at: string;
  shift: Shift;
  packageName: string;
  subPackageName: string;
  lat: number;
  lng: number;
  distance: number | null;
  withinFence: boolean;
  locationUncertain: boolean;
  faceMatched: boolean;
  faceScore: number | null;
  status: AttendanceStatus;
  totalHours: number | null;
};

export type ClockResult =
  | { state: "saved"; receipt: Receipt }
  /** The face did not pass and nothing is stored yet: the worker can rescan or submit it as flagged. */
  | { state: "warning"; reasons: FlagReason[]; distance: number | null }
  | { state: "error"; error: string };

export async function submitClock(form: FormData): Promise<ClockResult> {
  const fail = (error: string): ClockResult => ({ state: "error", error });

  const worker = await getWorker();
  if (!worker) return fail(SIGNED_OUT);
  if (!worker.face_descriptor) return fail("Scan your face for enrolment first.");

  const type = form.get("type") === "out" ? "out" : "in";
  const lat = Number(form.get("lat") || NaN);
  const lng = Number(form.get("lng") || NaN);
  if (!(Math.abs(lat) <= 90 && Math.abs(lng) <= 180)) return fail("Your location is missing. Turn on GPS and try again.");
  const given = Number(form.get("accuracy") || NaN);
  const accuracy = given >= 0 && Number.isFinite(given) ? given : null;
  const photo = await readPhoto(form.get("photo"));
  if (!photo) return fail("The photo is missing. Try again.");

  const db = createServiceClient();
  const open = await getOpenRecord(worker.id);
  if (type === "in" && open) return fail("You are already clocked in. Refresh the page.");
  if (type === "out" && !open) return fail("You have not clocked in, so you cannot clock out. Refresh the page.");

  const packageId = open?.package_id ?? String(form.get("packageId") ?? "");
  const subPackageId = open?.sub_package_id ?? String(form.get("subPackageId") ?? "");
  const shift = open?.shift ?? form.get("shift");
  if (shift !== "Day" && shift !== "Night") return fail("Choose Day or Night shift.");

  const [{ data: pkg }, { data: sub }] = await Promise.all([
    db.from("packages").select("*").eq("id", packageId).maybeSingle(),
    db.from("sub_packages").select("*").eq("id", subPackageId).eq("package_id", packageId).maybeSingle(),
  ]);
  // A package switched off mid-shift must not stop anyone from clocking out.
  if (!pkg || !sub || (type === "in" && !(pkg.is_active && sub.is_active))) {
    return fail("Choose your package and area again.");
  }

  const now = new Date();
  const at = now.toISOString();
  const decision = decideClock({
    now,
    shift,
    openRecord: open,
    position: { lat, lng, accuracy },
    site: pkg,
    enrolledFace: worker.face_descriptor,
    liveFace: parseDescriptor(form.get("descriptor")),
  });
  if (decision.askAgain && form.get("acceptFlag") !== "yes") {
    return { state: "warning", reasons: decision.reasons, distance: decision.distance };
  }

  // The time keeps a second shift on the same day from replacing evidence.
  const time = sgTimestamp(at).slice(11).replaceAll(":", "");
  const path = `${worker.id}/${decision.attendanceDate}_${type}_${time}.jpg`;

  const device = await identifyDevice(form.get("device"));

  let uploaded = false;
  try {
    await uploadPhoto(path, photo);
    uploaded = true;

    let totalHours: number | null = null;
    let logId = open?.id;
    if (open) {
      const { data, error } = await db
        .from("attendance_logs")
        .update({
          clock_out_at: at,
          clock_out_lat: lat,
          clock_out_lng: lng,
          clock_out_accuracy_m: accuracy,
          clock_out_distance_m: decision.distance,
          clock_out_within_fence: decision.withinFence,
          clock_out_location_uncertain: decision.locationUncertain,
          clock_out_photo_url: path,
          clock_out_reference_url: worker.face_reference_url,
          clock_out_face_match_score: decision.faceDistance,
          status: decision.status,
          flag_reason: decision.flagReason,
        })
        .eq("id", open.id)
        .is("clock_out_at", null)
        .select("total_hours")
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (!data) {
        await removePhoto(path);
        return fail("This shift was already clocked out. Refresh the page.");
      }
      totalHours = data.total_hours;
    } else {
      await flagMissedClockOuts(worker.id);
      const { data, error } = await db.from("attendance_logs").insert({
        worker_id: worker.id,
        trade: worker.trade,
        attendance_date: decision.attendanceDate,
        shift,
        package_id: pkg.id,
        sub_package_id: sub.id,
        package_unassigned: worker.packages.length > 0 && !worker.packages.includes(pkg.code),
        clock_in_at: at,
        clock_in_lat: lat,
        clock_in_lng: lng,
        clock_in_accuracy_m: accuracy,
        clock_in_distance_m: decision.distance,
        clock_in_within_fence: decision.withinFence,
        clock_in_location_uncertain: decision.locationUncertain,
        clock_in_photo_url: path,
        clock_in_reference_url: worker.face_reference_url,
        clock_in_face_match_score: decision.faceDistance,
        status: decision.status,
        flag_reason: decision.flagReason,
      }).select("id").single();
      if (error?.code === "23505") {
        await removePhoto(path);
        return fail("You are already clocked in. Refresh the page.");
      }
      if (error) throw new Error(error.message);
      logId = data.id;
    }
    // The clocking is saved by now, so nothing below may report it as failed.
    if (logId) await recordDevice(worker.id, device, { logId, side: type });

    return {
      state: "saved",
      receipt: {
        type,
        at,
        shift,
        packageName: pkg.name,
        subPackageName: sub.name,
        lat,
        lng,
        distance: decision.distance,
        withinFence: decision.withinFence,
        locationUncertain: decision.locationUncertain,
        faceMatched: decision.faceMatched,
        faceScore: decision.faceDistance,
        status: decision.status,
        totalHours,
      },
    };
  } catch (e) {
    console.error("submitClock failed", e);
    if (uploaded) await removePhoto(path).catch(() => {});
    return fail(TRY_AGAIN);
  }
}

/** A worker can only report PPE that is theirs and in use. */
export async function reportDamagedPpe(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const issueId = z.uuid().safeParse(form.get("issue_id"));
  if (!issueId.success) return { ok: false, error: TRY_AGAIN };
  const note = damageNoteSchema.safeParse(form.get("note"));
  if (!note.success) return { ok: false, error: note.error.issues[0].message };
  const photos = await readPhotos(form);
  if (!photos) return { ok: false, error: "A photo could not be read. Remove it and try again." };

  try {
    const db = createServiceClient();
    const earlier = await db.from("ppe_issues").select("damage_photos").eq("id", issueId.data).eq("worker_id", worker.id).maybeSingle();
    const paths = await uploadPhotos(photos, () => `${worker.id}/damage_${randomUUID()}.jpg`, PPE_BUCKET);
    const { data, error } = await db
      .from("ppe_issues")
      .update({
        status: "Damaged",
        damage_note: note.data,
        damage_photos: paths,
        damage_reported_at: new Date().toISOString(),
      })
      .eq("id", issueId.data)
      .eq("worker_id", worker.id)
      .eq("status", "In use")
      .select("id");
    if (error || data.length === 0) {
      await removePhotos(paths, PPE_BUCKET);
      if (error) throw new Error(error.message);
      return { ok: false, error: "This item was already reported or returned." };
    }
    await removePhotos(earlier.data?.damage_photos ?? [], PPE_BUCKET);
    revalidatePath("/worker/ppe");
    return { ok: true };
  } catch (e) {
    console.error("reportDamagedPpe failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}

/** PPE the worker already has, chosen from the types that admins keep, with at least one photo. */
export async function registerPpe(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const parsed = workerPpeSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { ppe_item_id, ppe_sub_item_id } = parsed.data;
  const photos = await readPhotos(form);
  if (!photos) return { ok: false, error: "A photo could not be read. Remove it and try again." };
  if (photos.length === 0) return { ok: false, error: "Add at least one photo." };

  try {
    const db = createServiceClient();
    const [item, subItems, held] = await Promise.all([
      db.from("ppe_items").select("id").eq("id", ppe_item_id).eq("is_active", true).maybeSingle(),
      db.from("ppe_sub_items").select("id").eq("ppe_item_id", ppe_item_id).eq("is_active", true),
      db.from("ppe_issues").select("ppe_sub_item_id").eq("worker_id", worker.id).eq("ppe_item_id", ppe_item_id).eq("status", "In use"),
    ]);
    const failed = item.error ?? subItems.error ?? held.error;
    if (failed) throw new Error(failed.message);
    const subIds = (subItems.data ?? []).map((s) => s.id);
    if (!item.data || (ppe_sub_item_id !== null && !subIds.includes(ppe_sub_item_id))) {
      return { ok: false, error: "This PPE is not in the list any more. Refresh the page." };
    }
    if (ppe_sub_item_id === null && subIds.length > 0) return { ok: false, error: "Choose the type or size." };
    if (held.data?.some((h) => h.ppe_sub_item_id === ppe_sub_item_id)) {
      return { ok: false, error: "This PPE is already in your list." };
    }

    const paths = await uploadPhotos(photos, () => `${worker.id}/${randomUUID()}.jpg`, PPE_BUCKET);
    const { error } = await db
      .from("ppe_issues")
      .insert({ ...parsed.data, worker_id: worker.id, photos: paths, added_by_worker: true });
    if (error) {
      await removePhotos(paths, PPE_BUCKET);
      throw new Error(error.message);
    }
    revalidatePath("/worker/ppe");
    return { ok: true };
  } catch (e) {
    console.error("registerPpe failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}

/** Proof photos for the worker's own item. Once sent, only an admin can change them. */
export async function submitPpePhotos(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const issueId = z.uuid().safeParse(form.get("issue_id"));
  if (!issueId.success) return { ok: false, error: TRY_AGAIN };
  const photos = await readPhotos(form);
  if (!photos) return { ok: false, error: "A photo could not be read. Remove it and try again." };
  if (photos.length === 0) return { ok: false, error: "Add at least one photo." };

  try {
    const paths = await uploadPhotos(photos, () => `${worker.id}/${randomUUID()}.jpg`, PPE_BUCKET);
    const { data, error } = await createServiceClient()
      .from("ppe_issues")
      .update({ photos: paths })
      .eq("id", issueId.data)
      .eq("worker_id", worker.id)
      .is("returned_at", null)
      .filter("photos", "eq", "{}")
      .select("id");
    if (error || data.length === 0) {
      await removePhotos(paths, PPE_BUCKET);
      if (error) throw new Error(error.message);
      return { ok: false, error: "This item already has photos. Ask your supervisor to change them." };
    }
    revalidatePath("/worker/ppe");
    return { ok: true };
  } catch (e) {
    console.error("submitPpePhotos failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}
