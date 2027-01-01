import type { AttendanceLog, AttendanceStatus, Package, Shift } from "@/lib/database.types";
import { attendanceDate } from "@/lib/dates";
import { faceDistance, isFaceMatch } from "@/lib/face-match";
import { checkGeofence, type Position } from "@/lib/geo";
import type { LateReason } from "@/lib/late-clocking";

/** Why a clock-in or clock-out needs an admin's judgement. */
export type FlagReason = "Outside Geofence" | "Location Uncertain" | "Low Face Match" | "No Face Detected";

type Clocking = {
  now: Date;
  shift: Shift;
  /** The worker's open record when clocking out, or null when clocking in. */
  openRecord: Pick<AttendanceLog, "attendance_date" | "flag_reason"> | null;
  position: Position;
  site: Pick<Package, "site_lat" | "site_lng" | "geofence_radius_m">;
  enrolledFace: number[];
  liveFace: number[] | null;
  /** What else an admin should look at, for a clocking that the phone sent later. */
  late?: LateReason[];
  /** They clock in at another place than the roster says. */
  elsewhere?: boolean;
};

export type ClockDecision = {
  /** Problems with this clocking only, not with an earlier one. */
  reasons: FlagReason[];
  /** A new face scan may help. Being outside the site is saved and reported without asking. */
  askAgain: boolean;
  status: AttendanceStatus;
  flagReason: string | null;
  attendanceDate: string;
  distance: number | null;
  withinFence: boolean;
  /** GPS was too vague to tell inside from outside. */
  locationUncertain: boolean;
  faceDistance: number | null;
  faceMatched: boolean;
};

/** All the rules for accepting or flagging a clocking. No reads or writes. */
export function decideClock(c: Clocking): ClockDecision {
  const fence = checkGeofence(c.position, c.site);
  const face = c.liveFace && Math.round(faceDistance(c.enrolledFace, c.liveFace) * 1000) / 1000;
  const faceMatched = isFaceMatch(face);

  const reasons: FlagReason[] = [];
  if (fence.uncertain) reasons.push("Location Uncertain");
  else if (!fence.within) reasons.push("Outside Geofence");
  if (face === null) reasons.push("No Face Detected");
  else if (!faceMatched) reasons.push("Low Face Match");

  const all = [...reasons, ...(c.elsewhere ? ["Not as Rostered"] : []), ...(c.late ?? [])];
  const newFlag = all.length > 0 && `Clock ${c.openRecord ? "Out" : "In"}: ${all.join(", ")}`;
  const flagReason = [c.openRecord?.flag_reason, newFlag].filter(Boolean).join("; ") || null;
  return {
    reasons,
    askAgain: !faceMatched,
    status: flagReason ? "Flagged" : c.openRecord ? "Completed" : "Clocked In",
    flagReason,
    attendanceDate: c.openRecord?.attendance_date ?? attendanceDate(c.now, c.shift),
    distance: fence.distance,
    withinFence: fence.within,
    locationUncertain: fence.uncertain,
    faceDistance: face,
    faceMatched,
  };
}
