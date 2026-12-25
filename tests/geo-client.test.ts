// @vitest-environment jsdom
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { getPosition } from "@/lib/geo-client";

let report: (accuracy: number) => void;
let failWith: (code: number) => void;
const clearWatch = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  clearWatch.mockReset();
  Object.defineProperty(navigator, "geolocation", {
    configurable: true,
    value: {
      clearWatch,
      watchPosition: (ok: PositionCallback, bad: PositionErrorCallback) => {
        report = (accuracy) => ok({ coords: { latitude: 1.3, longitude: 103.8, accuracy } } as GeolocationPosition);
        failWith = (code) => bad({ code, PERMISSION_DENIED: 1 } as GeolocationPositionError);
        return 7;
      },
    },
  });
});
afterEach(() => vi.useRealTimers());

it("stops as soon as the reading is good", async () => {
  const position = getPosition();
  report(900);
  report(12.4);
  await expect(position).resolves.toEqual({ lat: 1.3, lng: 103.8, accuracy: 12 });
  expect(clearWatch).toHaveBeenCalledWith(7);
});

it("settles for the best rough reading after 15 seconds", async () => {
  const position = getPosition();
  report(900);
  report(200);
  report(400);
  vi.advanceTimersByTime(15_000);
  await expect(position).resolves.toMatchObject({ accuracy: 200 });
});

it("takes a first reading that comes late, and explains when location is blocked", async () => {
  const late = getPosition();
  vi.advanceTimersByTime(16_000);
  report(500);
  await expect(late).resolves.toMatchObject({ accuracy: 500 });
  const blocked = getPosition();
  failWith(1);
  await expect(blocked).rejects.toThrow(/blocked/);
});
