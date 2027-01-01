import "server-only";
import { flagMissedClockOuts, getOpenRecord, parseDescriptor, readPhoto, removePhoto, uploadPhoto } from "@/lib/attendance";
import { decideClock, type FlagReason } from "@/lib/clock-decision";
import type { AttendanceStatus, Shift } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { identifyDevice, recordDevice } from "@/lib/device";
import { createServiceClient } from "@/lib/supabase/service";
import type { SignedInWorker } from "@/lib/worker-session";

const TRY_AGAIN = "Could not save. Check your connection and try again.";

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

/** Checks a clocking from a phone and saves it. `kiosk` is the one it was made on, if any. */
export async function saveClocking(worker: SignedInWorker, form: FormData, kiosk?: { name: string; packageIds: string[] }): Promise<ClockResult> {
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
  // A package switched off mid-shift, or one of another kiosk, must not stop anyone from clocking out.
  if (!pkg || !sub || (type === "in" && !(pkg.is_active && sub.is_active && (kiosk?.packageIds.includes(pkg.id) ?? true)))) {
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
    if (logId) await recordDevice(worker.id, device, { logId, side: type, kiosk: kiosk?.name });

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
    console.error("saveClocking failed", e);
    if (uploaded) await removePhoto(path).catch(() => {});
    return fail(TRY_AGAIN);
  }
}
