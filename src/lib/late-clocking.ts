// The rules for a clocking that a phone kept without internet and sent later. No reads or writes.
import type { AttendanceLog } from "@/lib/database.types";

/** A record left open longer than this counts as a missed clock-out. */
export const MAX_SHIFT_HOURS = 16;
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
/** Phones are often a minute or two off. */
const CLOCK_MAY_DIFFER_MS = 5 * MINUTE;
const LATE_MS = 24 * HOUR;
/** As for corrections, older days are for an admin. */
export const OLDEST_DAYS = 14;

/** Why a clocking that arrived late needs an admin's judgement. */
export type LateReason = "Phone Clock Changed" | "Sent Late";

/** All in milliseconds. `ahead` is how far the server's clock was ahead of the phone's. */
export type PhoneTimes = {
  /** The phone's clock when the worker clocked. */
  savedAt: number;
  /** The phone's clock when it sent this. */
  sentAt: number;
  /** What the phone last measured before the worker clocked, if it did. */
  ahead: number | null;
  /** The phone saw its own clock jump. */
  jumped: boolean;
};

/** When it really was, as well as can be told, and what an admin should look at. */
export function realTime(p: PhoneTimes, now: number): { at: Date; reasons: LateReason[] } {
  const aheadNow = now - p.sentAt;
  const changed = p.jumped || p.savedAt > p.sentAt + MINUTE || (p.ahead !== null && Math.abs(p.ahead - aheadNow) > CLOCK_MAY_DIFFER_MS);
  // A phone that is always ten minutes slow is put right. Of a clock that changed, the earlier measure fits better.
  const ahead = changed ? (p.ahead ?? aheadNow) : aheadNow;
  const at = Math.min(p.savedAt + (Math.abs(ahead) < MINUTE ? 0 : ahead), now);
  return { at: new Date(at), reasons: [...(changed ? ["Phone Clock Changed" as const] : []), ...(now - at > LATE_MS ? ["Sent Late" as const] : [])] };
}

type Log = Pick<AttendanceLog, "clock_in_at" | "clock_out_at" | "missed_clock_out">;
export type Place<L> =
  /** `missed`: the record cannot stay open, because the shift is long over or a later one has begun. */
  | { fits: true; open: L | null; missed: boolean }
  | { fits: false; reason: "already in" | "not in" };

/** Where a late clocking belongs among the worker's records around that time. */
export function placeLate<L extends Log>(type: "in" | "out", at: Date, logs: L[], now: Date): Place<L> {
  const time = at.getTime();
  const started = (l: L) => new Date(l.clock_in_at).getTime();
  const before = logs.filter((l) => started(l) <= time).sort((a, b) => started(b) - started(a))[0];
  const openThen = before && time - started(before) < MAX_SHIFT_HOURS * HOUR && before.clock_out_at === null ? before : null;
  if (type === "out") return openThen ? { fits: true, open: openThen, missed: false } : { fits: false, reason: "not in" };
  if (openThen || (before?.clock_out_at && new Date(before.clock_out_at).getTime() > time)) return { fits: false, reason: "already in" };
  return { fits: true, open: null, missed: now.getTime() - time >= MAX_SHIFT_HOURS * HOUR || logs.some((l) => started(l) > time) };
}

const MISSED = "Missed Clock Out";
/** The clock-out has arrived after all. Anything else that was flagged still is. */
export const withoutMissed = (flag: string | null) => flag?.split("; ").filter((part) => part !== MISSED).join("; ") || null;
export const withMissed = (flag: string | null) => [flag, MISSED].filter(Boolean).join("; ");
