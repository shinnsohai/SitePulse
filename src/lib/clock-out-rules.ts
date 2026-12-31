import type { ClockOutRule } from "@/lib/database.types";

/** The first row is as old as the app, so its date means nothing to anyone. */
export const FROM_THE_START = "2000-01-01";

type Rule = Pick<ClockOutRule, "from_date" | "minutes">;
/** The rule that holds on a day, and those that start later. Without a worker: the rule for everyone. */
export function ruleOn(rules: ClockOutRule[], workerId: string | null, day: string): { now: Rule | null; later: Rule[] } {
  const own = rules.filter((r) => r.worker_id === workerId).sort((a, b) => a.from_date.localeCompare(b.from_date));
  return { now: own.filter((r) => r.from_date <= day).at(-1) ?? null, later: own.filter((r) => r.from_date > day) };
}

export const minutesWords = (minutes: number) => (minutes === 0 ? "Real clock-out time" : `Up to ${minutes} ${minutes === 1 ? "minute" : "minutes"} early`);
/** What a rule of one worker says. */
export const ruleWords = (minutes: number | null) => (minutes === null ? "As everyone" : minutesWords(minutes));
