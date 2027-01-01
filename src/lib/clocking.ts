import "server-only";
import { flagMissedClockOuts, getOpenRecord, parseDescriptor, readPhoto, removePhoto, uploadPhoto } from "@/lib/attendance";
import { decideClock, type FlagReason } from "@/lib/clock-decision";
import type { AttendanceStatus, Shift } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { identifyDevice, recordDevice } from "@/lib/device";
import { type LateReason, MAX_SHIFT_HOURS, placeLate, withMissed, withoutMissed } from "@/lib/late-clocking";
import { loadList } from "@/lib/reference-data";
import { rosteredPlace } from "@/lib/roster";
import { createServiceClient } from "@/lib/supabase/service";
import { loadPlan } from "@/lib/worker-roster";
import type { SignedInWorker } from "@/lib/worker-session";

export const TRY_AGAIN = "Could not save. Check your connection and try again.";
export const ALREADY_IN = "You are already clocked in. Refresh the page.";
export const NOT_IN = "You have not clocked in, so you cannot clock out. Refresh the page.";
const KEY = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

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
  /** Clocked in at another place than the roster says. */
  elsewhere: boolean;
};

export type ClockResult =
  | { state: "saved"; receipt: Receipt }
  /** The face did not pass and nothing is stored yet: the worker can rescan or submit it as flagged. */
  | { state: "warning"; reasons: FlagReason[]; distance: number | null }
  | { state: "error"; error: string };

/** The records that a late clocking may belong to or clash with. */
async function recordsAround(workerId: string, at: Date) {
  const { data, error } = await createServiceClient()
    .from("attendance_logs")
    .select("*")
    .eq("worker_id", workerId)
    .gt("clock_in_at", new Date(at.getTime() - 2 * MAX_SHIFT_HOURS * 3_600_000).toISOString());
  if (error) throw new Error(`Could not load the records: ${error.message}`);
  return data;
}

/**
 * Checks a clocking from a phone and saves it. `kiosk` is the one it was made on, if any.
 * `late` is for one that the phone kept without internet: it has its own time, and is never asked about again.
 */
export async function saveClocking(
  worker: SignedInWorker,
  form: FormData,
  kiosk?: { name: string; packageIds?: string[] },
  late?: { at: Date; reasons: LateReason[] },
): Promise<ClockResult> {
  const fail = (error: string): ClockResult => ({ state: "error", error });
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
  const place = late && placeLate(type, late.at, await recordsAround(worker.id, late.at), new Date());
  if (place && !place.fits) return fail(place.reason === "already in" ? ALREADY_IN : NOT_IN);
  const open = place ? place.open : await getOpenRecord(worker.id);
  if (type === "in" && open) return fail(ALREADY_IN);
  if (type === "out" && !open) return fail(NOT_IN);

  const packageId = open?.package_id ?? String(form.get("packageId") ?? "");
  const subPackageId = open?.sub_package_id ?? String(form.get("subPackageId") ?? "");
  const shift = open?.shift ?? form.get("shift");
  if (shift !== "Day" && shift !== "Night") return fail("Choose Day or Night shift.");

  const [{ data: pkg }, { data: sub }] = await Promise.all([
    db.from("packages").select("*").eq("id", packageId).maybeSingle(),
    db.from("sub_packages").select("*").eq("id", subPackageId).eq("package_id", packageId).maybeSingle(),
  ]);
  // A package switched off mid-shift, or one of another kiosk, must not stop anyone from clocking out.
  // A late clocking was allowed when it was made.
  if (!pkg || !sub || (type === "in" && !late && !(pkg.is_active && sub.is_active && (kiosk?.packageIds?.includes(pkg.id) ?? true)))) {
    return fail("Choose your package and area again.");
  }

  const now = late?.at ?? new Date();
  const at = now.toISOString();
  const plan = type === "in" ? await loadPlan(worker.id, now, shift) : null;
  const onRoster = rosteredPlace(plan, { shift, packageId: pkg.id, subPackageId: sub.id });
  const elsewhere = onRoster === "elsewhere";
  const decision = decideClock({
    now,
    shift,
    openRecord: open && { ...open, flag_reason: withoutMissed(open.flag_reason) },
    position: { lat, lng, accuracy },
    site: pkg,
    enrolledFace: worker.face_descriptor,
    liveFace: parseDescriptor(form.get("descriptor")),
    late: late?.reasons,
    elsewhere,
  });
  if (!late && decision.askAgain && form.get("acceptFlag") !== "yes") {
    return { state: "warning", reasons: decision.reasons, distance: decision.distance };
  }

  // The time keeps a second shift on the same day from replacing evidence.
  const time = sgTimestamp(at).slice(11).replaceAll(":", "");
  // Made on the phone, so that a clocking that arrives twice counts once.
  const givenKey = String(form.get("key") ?? "");
  const key = KEY.test(givenKey) ? givenKey : null;
  const path = `${worker.id}/${decision.attendanceDate}_${type}_${time}${late && key ? `_${key}` : ""}.jpg`;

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
          clock_out_key: key,
          missed_clock_out: false,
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
      const roleId = onRoster && onRoster !== "elsewhere" ? onRoster.role_id : undefined;
      const { data, error } = await db.from("attendance_logs").insert({
        worker_id: worker.id,
        trade: worker.trade,
        attendance_date: decision.attendanceDate,
        shift,
        package_id: pkg.id,
        sub_package_id: sub.id,
        role: roleId ? ((await loadList("trades")).find((t) => t.id === roleId)?.name ?? null) : null,
        rostered: elsewhere ? plan!.map(({ shift, package_id, sub_package_id, role_id }) => ({ shift, package_id, sub_package_id, role_id })) : null,
        // The roster may send someone to any package.
        package_unassigned: (onRoster === null || elsewhere) && worker.packages.length > 0 && !worker.packages.includes(pkg.code),
        clock_in_at: at,
        clock_in_key: key,
        clock_in_lat: lat,
        clock_in_lng: lng,
        clock_in_accuracy_m: accuracy,
        clock_in_distance_m: decision.distance,
        clock_in_within_fence: decision.withinFence,
        clock_in_location_uncertain: decision.locationUncertain,
        clock_in_photo_url: path,
        clock_in_reference_url: worker.face_reference_url,
        clock_in_face_match_score: decision.faceDistance,
        // Its clock-out may still come, or never did.
        ...(place?.missed
          ? { missed_clock_out: true, status: "Flagged" as const, flag_reason: withMissed(decision.flagReason) }
          : { status: decision.status, flag_reason: decision.flagReason }),
      }).select("id").single();
      if (error?.code === "23505") {
        await removePhoto(path);
        return fail(ALREADY_IN);
      }
      if (error) throw new Error(error.message);
      logId = data.id;
    }
    // The clocking is saved by now, so nothing below may report it as failed.
    if (logId) await recordDevice(worker.id, device, { logId, side: type, kiosk: kiosk?.name, receivedAt: late && new Date().toISOString() });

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
        elsewhere,
      },
    };
  } catch (e) {
    console.error("saveClocking failed", e);
    if (uploaded) await removePhoto(path).catch(() => {});
    return fail(TRY_AGAIN);
  }
}
