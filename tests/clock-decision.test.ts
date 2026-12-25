import { expect, it } from "vitest";
import { decideClock } from "@/lib/clock-decision";

const face = (first: number) => [first, ...Array<number>(127).fill(0)];
const base = {
  now: new Date("2026-01-05T01:00:00Z"), // 09:00 in Singapore
  shift: "Day" as const,
  openRecord: null,
  position: { lat: 1.3, lng: 103.8, accuracy: 10 as number | null },
  site: { site_lat: 1.3, site_lng: 103.8, geofence_radius_m: 500 },
  enrolledFace: face(0),
  liveFace: face(0.3) as number[] | null,
};
const open = (flag_reason: string | null = null) => ({ attendance_date: "2026-01-04", flag_reason });

it("accepts a matching face on site", () => {
  expect(decideClock(base)).toMatchObject({ reasons: [], status: "Clocked In", flagReason: null, attendanceDate: "2026-01-05" });
  expect(decideClock({ ...base, openRecord: open() })).toMatchObject({ status: "Completed", flagReason: null });
});

it("treats a face distance of 0.55 as no match", () => {
  expect(decideClock({ ...base, liveFace: face(0.549) }).reasons).toEqual([]);
  expect(decideClock({ ...base, liveFace: face(0.55) }).reasons).toEqual(["Low Face Match"]);
});

it("names every problem and flags the record", () => {
  expect(decideClock({ ...base, position: { ...base.position, lat: 1.4 }, liveFace: null })).toMatchObject({
    reasons: ["Outside Geofence", "No Face Detected"],
    status: "Flagged",
    flagReason: "Clock In: Outside Geofence, No Face Detected",
  });
});

it("lets a clocking away from the site through, but asks for another face scan", () => {
  const away = { ...base, position: { ...base.position, lat: 1.4 } };
  expect(decideClock(away)).toMatchObject({ askAgain: false, withinFence: false, status: "Flagged", flagReason: "Clock In: Outside Geofence" });
  expect(decideClock({ ...away, liveFace: null }).askAgain).toBe(true);
  expect(decideClock({ ...base, liveFace: face(0.9) }).askAgain).toBe(true);
  expect(decideClock(base).askAgain).toBe(false);
});

it("flags a vague location for review without calling it outside, and lets it through", () => {
  expect(decideClock({ ...base, position: { ...base.position, accuracy: 3000 } })).toMatchObject({
    reasons: ["Location Uncertain"], askAgain: false, withinFence: true, locationUncertain: true,
    status: "Flagged", flagReason: "Clock In: Location Uncertain",
  });
});

it("keeps a flag from clock-in even when the clock-out is fine", () => {
  const flag = "Clock In: Outside Geofence";
  expect(decideClock({ ...base, openRecord: open(flag) })).toMatchObject({ reasons: [], status: "Flagged", flagReason: flag });
  expect(decideClock({ ...base, openRecord: open(flag), liveFace: face(0.9) }).flagReason).toBe(
    "Clock In: Outside Geofence; Clock Out: Low Face Match",
  );
});

it("keeps the clock-in's attendance date when clocking out the next day", () => {
  expect(decideClock({ ...base, openRecord: open() }).attendanceDate).toBe("2026-01-04");
});
