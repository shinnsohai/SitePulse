export const DESCRIPTOR_LENGTH = 128;

/** Euclidean distance below this counts as the same person. Lower is closer. */
export const MATCH_THRESHOLD = 0.55;

export const isFaceMatch = (distance: number | null) => distance !== null && distance < MATCH_THRESHOLD;

export function faceDistance(a: ArrayLike<number>, b: ArrayLike<number>): number {
  if (a.length !== b.length) throw new Error("Descriptor lengths differ");
  let sum = 0;
  for (let i = 0; i < a.length; i++) sum += (a[i] - b[i]) ** 2;
  return Math.sqrt(sum);
}

// A kiosk looks for one person among everyone, where the limit above would mix people up: many have someone
// else within it. Among the enrolled faces, nobody has another person within 0.40.
const KIOSK_THRESHOLD = 0.4;
/** How much further away the next person must be. */
const KIOSK_GAP = 0.05;

/** The one worker a face clearly belongs to, from the nearest two, or null. They still confirm their name. */
export function clearMatch(nearest: { worker_id: string; distance: number }[]): string | null {
  const [first, second] = nearest;
  if (!first || first.distance >= KIOSK_THRESHOLD) return null;
  return second && second.distance - first.distance < KIOSK_GAP ? null : first.worker_id;
}
