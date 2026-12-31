"use server";

import { randomUUID } from "node:crypto";
import { compare, hash } from "bcryptjs";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { z } from "zod";
import { revalidatePath, updateTag } from "next/cache";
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
import { areNewFiles, type UploadLink, uploadLinks } from "@/lib/certificate-files";
import { decideClock, type FlagReason } from "@/lib/clock-decision";
import { correctionTimes } from "@/lib/corrections";
import type { AttendanceStatus, Shift } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { identifyDevice, recordDevice } from "@/lib/device";
import { faceDistance } from "@/lib/face-match";
import { LANGUAGE_COOKIE, loadLanguage } from "@/lib/i18n/server";
import { LANGUAGE_CODES } from "@/lib/i18n/translator";
import { saveSignature } from "@/lib/signatures";
import { CERTIFICATE_BUCKET, createServiceClient, LEAVE_BUCKET, PPE_BUCKET } from "@/lib/supabase/service";
import { waitMs } from "@/lib/supabase/patient-fetch";
import { forWorker, type SheetCard } from "@/lib/timecard";
import { loadSheets, toSignTag } from "@/lib/timecards";
import { addedDaySchema, type CertificateInput, certificateSchema, correctionSchema, damageNoteSchema, detailReportSchema, leaveSchema, monthSchema, ownPinSchema, plainDigits, pushSubscriptionSchema, seenSchema, typedPin, workerPpeSchema } from "@/lib/validation";
import { endWorkerSession, getWorker, startWorkerSession } from "@/lib/worker-session";

const SIGNED_OUT = "You have been signed out. Please sign in again.";
const TRY_AGAIN = "Could not save. Check your connection and try again.";

// Compared against when the ID is unknown, so both cases take equally long.
const DUMMY_HASH = "$2b$10$m72tsWu66j.VPD8kakEfFe3jOQaLeOJwi7K.6Wj9.idHO4hvSfVOW";

/** Kept on this phone for a year. Set here, because iPhones delete cookies that a page sets itself after 7 days. */
export async function chooseLanguage(form: FormData) {
  const language = LANGUAGE_CODES.find((l) => l === form.get("language"));
  if (!language) return;
  (await cookies()).set(LANGUAGE_COOKIE, language, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/worker",
    maxAge: 365 * 24 * 60 * 60,
  });
  // Reminders on their phones follow the language they read now.
  const worker = await getWorker();
  if (!worker) return;
  const { error } = await createServiceClient().from("push_subscriptions").update({ language }).eq("worker_id", worker.id);
  if (error) console.error("Could not change the language of reminders", error);
}

/** Counts as a try, so that five wrong PINs lock the worker wherever they are typed. */
async function checkPin(code: string, pin: string): Promise<{ workerId: string } | { error: string }> {
  const { data, error } = await createServiceClient().rpc("claim_login_attempt", { p_worker_code: code });
  if (error) {
    console.error("claim_login_attempt failed", error);
    return { error: "Sign-in is not available right now. Try again." };
  }
  const attempt = data[0];
  if (attempt?.is_locked) return { error: "Too many wrong PINs. Wait 15 minutes or ask your supervisor." };
  const matches = await compare(pin, attempt?.pass_hash ?? DUMMY_HASH);
  return attempt && matches ? { workerId: attempt.worker_id } : { error: "Wrong Worker ID or PIN." };
}

export async function loginWorker(_: string | null, form: FormData): Promise<string | null> {
  const code = plainDigits(String(form.get("code") ?? "")).trim().toUpperCase();
  const pin = typedPin(form.get("pin"));
  if (!code || !pin) return "Enter your Worker ID and PIN.";
  if (code.length > 40 || pin.length > 72) return "Wrong Worker ID or PIN.";

  const checked = await checkPin(code, pin);
  if ("error" in checked) return checked.error;
  await startWorkerSession(checked.workerId);
  const device = await identifyDevice(form.get("device"));
  const [reset] = await Promise.all([
    // The PIN was right, so a slow database must not keep the worker waiting here.
    createServiceClient().from("workers").update({ failed_attempts: 0, locked_until: null }).eq("id", checked.workerId).abortSignal(AbortSignal.timeout(waitMs())),
    recordDevice(checked.workerId, device),
  ]);
  if (reset.error) console.error("Could not clear the wrong PINs", reset.error);
  redirect("/worker");
}

export async function logoutWorker() {
  await endWorkerSession();
  redirect("/worker/login");
}

export async function changePin(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const current = typedPin(form.get("current"));
  const pin = ownPinSchema.safeParse(form.get("pin"));
  if (!pin.success) return { ok: false, error: pin.error.issues[0].message };
  if (pin.data !== typedPin(form.get("again"))) return { ok: false, error: "The two new PINs are not the same." };
  if (pin.data === current) return { ok: false, error: "Choose a PIN that is not the one you use now." };
  if (current.length > 72) return { ok: false, error: "The PIN you use now is wrong." };

  const checked = await checkPin(worker.worker_code, current);
  if ("error" in checked) {
    return { ok: false, error: checked.error.startsWith("Wrong") ? "The PIN you use now is wrong." : checked.error };
  }
  const { error } = await createServiceClient()
    .from("workers")
    .update({ pass_hash: await hash(pin.data, 10), pin_changed_at: new Date().toISOString(), failed_attempts: 0, locked_until: null })
    .eq("id", worker.id);
  if (error) {
    console.error("changePin failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker", "layout");
  return { ok: true };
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
    // The phone remembers that Clock sent an unscanned worker here. Without this it would show the camera again.
    revalidatePath("/worker", "layout");
    return { ok: true };
  } catch (e) {
    console.error("enrollFace failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}

/** Sends a new face for an admin to compare. The enrolled one keeps working until then. */
export async function sendNewFace(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  if (!worker.face_descriptor) return { ok: false, error: "Scan your face for enrolment first." };
  const descriptor = parseDescriptor(form.get("descriptor"));
  const photo = await readPhoto(form.get("photo"));
  if (!descriptor || !photo) return { ok: false, error: "The photo was not clear. Try again." };
  try {
    const path = `${worker.id}/reference_${randomUUID()}.jpg`;
    await uploadPhoto(path, photo);
    const { error } = await createServiceClient().from("face_changes").insert({
      worker_id: worker.id,
      descriptor,
      photo: path,
      match_score: Math.round(faceDistance(worker.face_descriptor, descriptor) * 1000) / 1000,
    });
    if (error) {
      await removePhoto(path);
      if (error.code === "23505") return { ok: false, error: "You have already sent a new face. Wait for the check." };
      throw new Error(error.message);
    }
  } catch (e) {
    console.error("sendNewFace failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/details");
  return { ok: true };
}

/** Saves the e-sign that the worker drew, for signing their timecards. */
export async function saveMySignature(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  try {
    if (!(await saveSignature({ worker_id: worker.id }, form.get("signature")))) return { ok: false, error: "The e-sign could not be read. Draw it again." };
  } catch (e) {
    console.error("saveMySignature failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/details");
  revalidatePath("/worker/timecard");
  return { ok: true };
}

/** Signs days or a whole month with the worker's own e-sign. The database refuses hours that are not as they were shown. */
async function signTimecard(sign: (workerId: string) => PromiseLike<{ error: { code?: string; message: string } | null }>): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const { error } = await sign(worker.id);
  if (error) {
    if (error.code !== "P0001") console.error("signTimecard failed", error);
    revalidatePath("/worker/timecard");
    return { ok: false, error: error.code === "P0001" ? error.message : TRY_AGAIN };
  }
  updateTag(toSignTag(worker.id));
  revalidatePath("/worker", "layout");
  return { ok: true };
}

export async function signMyDays(seen: Record<string, string>): Promise<ActionResult> {
  const parsed = seenSchema.safeParse(seen);
  if (!parsed.success) return { ok: false, error: TRY_AGAIN };
  return signTimecard((p_worker) => createServiceClient().rpc("sign_timecard_days", { p_worker, p_seen: parsed.data }));
}

export async function signMyMonth(month: string, content: string): Promise<ActionResult> {
  const parsed = z.object({ month: monthSchema, content: z.string().min(1).max(100) }).safeParse({ month, content });
  if (!parsed.success) return { ok: false, error: TRY_AGAIN };
  return signTimecard((p_worker) =>
    createServiceClient().rpc("sign_timecard_month", { p_worker, p_month: `${parsed.data.month}-01`, p_seen: parsed.data.content }),
  );
}

/** The worker's own sheet, to look at or save. */
export async function loadMySheet(month: string): Promise<ActionResult<SheetCard[]>> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const parsed = monthSchema.safeParse(month);
  if (!parsed.success) return { ok: false, error: TRY_AGAIN };
  try {
    return { ok: true, data: (await loadSheets(createServiceClient(), parsed.data, [worker.id])).map(forWorker) };
  } catch (e) {
    console.error("loadMySheet failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}

/** Links to send the photos or PDFs of a certificate to, before sending the certificate itself. */
export async function startCertificateUpload(kinds: ("jpg" | "pdf")[]): Promise<ActionResult<UploadLink[]>> {
  const worker = await getWorker();
  return worker ? uploadLinks(worker.id, kinds) : { ok: false, error: SIGNED_OUT };
}

/** Sends a certificate, which counts once an admin has accepted it. */
export async function sendCertificate(input: CertificateInput): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const parsed = certificateSchema.safeParse(input);
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { files } = parsed.data;
  if (files.length === 0) return { ok: false, error: "Add a photo or PDF of the certificate." };
  if (!(await areNewFiles(worker.id, files))) return { ok: false, error: "A file did not arrive. Choose it again." };
  const db = createServiceClient();
  const { data: listed } = await db.from("permits").select("id").eq("id", parsed.data.permit_id).eq("is_active", true).maybeSingle();
  const { error } = listed
    ? await db.from("certificates").insert({ worker_id: worker.id, ...parsed.data, status: "Waiting", sent_by_worker: true })
    : { error: { code: "23503", message: "not in the list" } };
  if (error) {
    await removePhotos(files, CERTIFICATE_BUCKET);
    if (error.code === "23505") return { ok: false, error: "You have already sent this certificate. Wait for the check." };
    if (error.code === "23503") return { ok: false, error: "Choose the certificate." };
    console.error("sendCertificate failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/details");
  return { ok: true };
}

/** Takes back a certificate that no admin has checked yet. */
export async function withdrawCertificate(certificateId: string): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const { data, error } = z.uuid().safeParse(certificateId).success
    ? await createServiceClient().from("certificates").delete().eq("id", certificateId).eq("worker_id", worker.id).eq("status", "Waiting").select("files")
    : { data: [], error: null };
  if (error) {
    console.error("withdrawCertificate failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/details");
  if (data.length === 0) return { ok: false, error: "Your supervisor has already checked this." };
  await removePhotos(data[0].files, CERTIFICATE_BUCKET);
  return { ok: true };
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

/** Asks an admin to correct one of the worker's own records, or to add a day that has none. */
export async function requestCorrection(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const parsed = correctionSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const { log_id, from, to, reason } = parsed.data;
  const db = createServiceClient();

  let about: { attendance_date: string; shift: Shift; package_id: string; sub_package_id: string };
  let original: { originalIn?: string; originalOut?: string | null } = {};
  if (log_id) {
    const { data, error } = await db
      .from("attendance_logs")
      .select("attendance_date, shift, package_id, sub_package_id, clock_in_at, clock_out_at")
      .eq("id", log_id)
      .eq("worker_id", worker.id)
      .maybeSingle();
    if (error) console.error("requestCorrection failed", error);
    if (!data) return { ok: false, error: error ? TRY_AGAIN : "This record no longer exists." };
    const { clock_in_at, clock_out_at, ...rest } = data;
    about = rest;
    original = { originalIn: clock_in_at, originalOut: clock_out_at };
  } else {
    const day = addedDaySchema.safeParse(Object.fromEntries(form));
    if (!day.success) return { ok: false, error: day.error.issues[0].message };
    about = { attendance_date: parsed.data.date, ...day.data };
  }

  const times = correctionTimes({ date: about.attendance_date, shift: about.shift, from, to, ...original });
  if (!times) return { ok: false, error: "Enter when you started and when you left." };
  if (times.inAt === original.originalIn && times.outAt === original.originalOut) {
    return { ok: false, error: "These are the times we already have." };
  }
  // The database checks the day, the times and overlaps, and copies what the record says now.
  const { error } = await db.from("attendance_corrections").insert({
    ...about, worker_id: worker.id, log_id, asked_in_at: times.inAt, asked_out_at: times.outAt, reason,
  });
  if (error?.code === "P0001") return { ok: false, error: error.message };
  if (error?.code === "23505") return { ok: false, error: "You already asked about this. Wait for the answer." };
  if (error?.code === "23503") return { ok: false, error: "Choose your package and area again." };
  if (error) {
    console.error("requestCorrection failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/attendance");
  return { ok: true };
}

/** Only while no admin has decided. */
export async function withdrawCorrection(correctionId: string): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  if (!z.uuid().safeParse(correctionId).success) return { ok: false, error: TRY_AGAIN };
  const { error } = await createServiceClient()
    .from("attendance_corrections")
    .delete()
    .eq("id", correctionId)
    .eq("worker_id", worker.id)
    .eq("status", "Pending");
  if (error) {
    console.error("withdrawCorrection failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/attendance");
  return { ok: true };
}

/** Asks an admin to look at the worker's details. Only one report can be open at a time. */
export async function reportWrongDetails(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const note = detailReportSchema.safeParse(form.get("note") ?? "");
  if (!note.success) return { ok: false, error: note.error.issues[0].message };
  const { error } = await createServiceClient().from("detail_reports").insert({ worker_id: worker.id, note: note.data });
  if (error?.code === "23505") return { ok: false, error: "You already asked about this. Wait for the answer." };
  if (error) {
    console.error("reportWrongDetails failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker/details");
  return { ok: true };
}

/** Whole days away, with at most one photo. The database checks the days. */
export async function askForLeave(form: FormData): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const parsed = leaveSchema.safeParse(Object.fromEntries(form));
  if (!parsed.success) return { ok: false, error: parsed.error.issues[0].message };
  const photos = await readPhotos(form);
  if (!photos) return { ok: false, error: "A photo could not be read. Remove it and try again." };
  if (photos.length > 1) return { ok: false, error: "You can add one photo." };

  try {
    const paths = await uploadPhotos(photos, () => `${worker.id}/${randomUUID()}.jpg`, LEAVE_BUCKET);
    const { error } = await createServiceClient()
      .from("leave_requests")
      .insert({ ...parsed.data, worker_id: worker.id, photo_path: paths[0] ?? null });
    if (error) {
      await removePhotos(paths, LEAVE_BUCKET);
      if (error.code === "P0001") return { ok: false, error: error.message };
      throw new Error(error.message);
    }
    revalidatePath("/worker/leave");
    revalidatePath("/worker/attendance");
    return { ok: true };
  } catch (e) {
    console.error("askForLeave failed", e);
    return { ok: false, error: TRY_AGAIN };
  }
}

/** Only while no admin has decided. The photo goes with it. */
export async function withdrawLeave(leaveId: string): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  if (!z.uuid().safeParse(leaveId).success) return { ok: false, error: TRY_AGAIN };
  const { data, error } = await createServiceClient()
    .from("leave_requests")
    .delete()
    .eq("id", leaveId)
    .eq("worker_id", worker.id)
    .eq("status", "Pending")
    .select("photo_path");
  if (error) {
    console.error("withdrawLeave failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  await removePhotos(data.flatMap((r) => r.photo_path ?? []), LEAVE_BUCKET);
  revalidatePath("/worker/leave");
  revalidatePath("/worker/attendance");
  return data.length > 0 ? { ok: true } : { ok: false, error: "This request was already answered. Refresh the page." };
}

/** Sends this worker's clock-out reminders to this phone, and no longer those of anyone who used it before. */
export async function saveReminderPhone(subscription: unknown): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const parsed = pushSubscriptionSchema.safeParse(subscription);
  if (!parsed.success) return { ok: false, error: "This browser cannot show reminders." };
  const { endpoint, keys } = parsed.data;
  const { language } = await loadLanguage();
  const { error } = await createServiceClient()
    .from("push_subscriptions")
    .upsert({ endpoint, ...keys, worker_id: worker.id, language }, { onConflict: "endpoint" });
  if (error) {
    console.error("saveReminderPhone failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker", "layout");
  return { ok: true };
}

export async function forgetReminderPhone(endpoint: string): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  const { error } = await createServiceClient().from("push_subscriptions").delete().eq("endpoint", String(endpoint)).eq("worker_id", worker.id);
  if (error) {
    console.error("forgetReminderPhone failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker", "layout");
  return { ok: true };
}

/** Only for a notice that is meant for this worker. `editedAt` tells which version was on their screen. */
export async function markNoticeRead(noticeId: string, editedAt: string | null): Promise<ActionResult> {
  const worker = await getWorker();
  if (!worker) return { ok: false, error: SIGNED_OUT };
  if (!z.uuid().safeParse(noticeId).success) return { ok: false, error: TRY_AGAIN };
  const db = createServiceClient();
  const [{ data, error }, version] = await Promise.all([
    db.from("notice_audience").select("read_at").eq("notice_id", noticeId).eq("worker_id", worker.id).maybeSingle(),
    db.from("notices").select("edited_at").eq("id", noticeId).maybeSingle(),
  ]);
  if (version.data && version.data.edited_at !== editedAt) {
    revalidatePath("/worker", "layout");
    return { ok: false, error: "This notice has changed. Read it again." };
  }
  if (data && !data.read_at) {
    const saved = await db.from("notice_reads").insert({ notice_id: noticeId, worker_id: worker.id });
    // 23505: read a moment ago, in another tab.
    if (saved.error && saved.error.code !== "23505") {
      console.error("markNoticeRead failed", saved.error);
      return { ok: false, error: TRY_AGAIN };
    }
  } else if (error) {
    console.error("markNoticeRead failed", error);
    return { ok: false, error: TRY_AGAIN };
  }
  revalidatePath("/worker", "layout");
  return { ok: true };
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
