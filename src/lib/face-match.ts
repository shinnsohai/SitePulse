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
