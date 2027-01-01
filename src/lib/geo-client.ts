import type { Position } from "@/lib/geo";

/** `at` is when it was measured, in milliseconds, often by the clock of the satellites. */
export type PhonePosition = Position & { at?: number };

/** Good enough to stop waiting for a better reading. */
const GOOD_M = 25;
const IMPROVE_MS = 15_000;

/**
 * The best position the phone finds within 15 seconds. The first reading is
 * often a rough guess from the network, so this waits for GPS to narrow it down.
 */
export function getPosition(): Promise<PhonePosition> {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error("This phone cannot share its location."));
    let best: PhonePosition | null = null;
    let waited = false;
    const stop = () => {
      navigator.geolocation.clearWatch(watch);
      clearTimeout(timer);
    };
    const done = () => {
      stop();
      if (best) resolve(best);
    };
    const watch = navigator.geolocation.watchPosition(
      ({ coords, timestamp }) => {
        if (!best || coords.accuracy < (best.accuracy ?? Infinity)) {
          best = { lat: coords.latitude, lng: coords.longitude, accuracy: Math.round(coords.accuracy), at: timestamp };
        }
        if (waited || coords.accuracy <= GOOD_M) done();
      },
      (e) => {
        if (best) return done();
        stop();
        reject(
          new Error(
            e.code === e.PERMISSION_DENIED
              ? "Location is blocked. Allow location for this site in your browser settings, then try again."
              : "Could not find your location. Turn on GPS, move to an open area, then try again.",
          ),
        );
      },
      { enableHighAccuracy: true, timeout: 25_000, maximumAge: 0 },
    );
    const timer = setTimeout(() => {
      waited = true;
      if (best) done();
    }, IMPROVE_MS);
  });
}
