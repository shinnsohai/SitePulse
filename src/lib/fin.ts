const WEIGHTS = [2, 7, 6, 5, 4, 3, 2];
/** The letters by remainder, and what is added to the sum first. */
const SERIES: Record<string, [letters: string, offset: number]> = {
  S: ["JZIHGFEDCBA", 0],
  T: ["JZIHGFEDCBA", 4],
  F: ["XWUTRQPNMLK", 0],
  G: ["XWUTRQPNMLK", 4],
  M: ["XWUTRQPNJLK", 3],
};

/** True when the last letter does not fit the digits, so something was probably mistyped. Only a hint: never refuse a FIN for it. */
export function finLooksWrong(fin: string | null | undefined): boolean {
  const typed = (fin ?? "").trim().toUpperCase();
  if (!/^[STFGM]\d{7}[A-Z]$/.test(typed)) return false;
  const [letters, offset] = SERIES[typed[0]];
  const sum = WEIGHTS.reduce((total, weight, i) => total + weight * Number(typed[i + 1]), offset);
  return letters[sum % 11] !== typed[8];
}
