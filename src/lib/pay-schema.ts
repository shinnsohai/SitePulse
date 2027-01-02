import { z } from "zod";
import { isDate } from "@/lib/dates";
import { FIRST_PAY_DAY, NEW_SETTINGS, OWN_RATES, readOwnRate, UNPAID, WEEKDAYS, WHENS } from "@/lib/pay";

export const text = (label: string, max: number) => z.string().trim().min(1, `Enter the ${label}.`).max(max, `The ${label} is too long.`);
const note = z.string().trim().max(300, "The note is too long.").nullable().transform((s) => s || null);
export const number = (label: string, min: number, max: number) =>
  z.number(`Enter a number for ${label}.`).min(min, `${label[0].toUpperCase()}${label.slice(1)} cannot be less than ${min}.`).max(max, `${label[0].toUpperCase()}${label.slice(1)} cannot be more than ${max}.`);
const realDate = (d: string) => isDate(d) && new Date(d).toISOString().startsWith(d);

export const payDaySchema = z.string().refine((d) => realDate(d) && d >= FIRST_PAY_DAY && d < "2100", "Choose a start date from 1 December 2026.");
/** Why something below MOM's minimum is saved. */
export const payReasonSchema = z.string().trim().max(300, "The reason is too long.");

export const payLineSchema = z
  .object({
    name: text("name of the rule", 80),
    when: z.enum(WHENS, "Choose when the rule applies."),
    from: number("the start hour", 0, 24),
    to: number("the end hour", 0, 24).nullable(),
    pays: z.enum(["times", "hour", "day"], "Choose how the rule pays."),
    value: number("what the rule pays", 0, 10_000),
    floor: number("the least pay", 0, 10).nullable().transform((n) => n || null),
    own: z.enum(OWN_RATES, "Choose one of the workers' own rates, or none.").nullable(),
  })
  .refine((l) => l.to === null || l.to > l.from, { error: "The end hour must be later than the start hour.", path: ["to"] })
  .refine((l) => l.own === null || l.pays !== "day", { error: "An amount for the whole day cannot be replaced by a worker's own rate.", path: ["own"] })
  .refine((l) => l.floor === null || ["Normal day", "Rest day", "Public holiday"].includes(l.when), { error: "Only rules for a normal day, rest day or public holiday can have a least pay.", path: ["floor"] });

export const paySettingsSchema = z
  .object({
    day_hours: number("hours a day", 1, 24),
    saturday_hours: number("normal hours on a Saturday", 0, 24).nullish().transform((n) => n || null),
    week_hours: number("hours a week", 1, 168),
    days_per_week: number("days a week", 1, 7),
    rest_day: z.enum(WEEKDAYS, "Choose the rest day."),
    min_hours: number("the minimum hours", 0, 400).nullable().transform((n) => n || null),
    unpaid: z.enum(Object.keys(UNPAID) as (keyof typeof UNPAID)[], "Choose how unpaid days are taken off."),
    over_week: z.boolean("Write Yes or No."),
    pay_holidays: z.boolean("Write Yes or No."),
    pay_leave: z.boolean("Write Yes or No."),
    annual_first: number("annual leave in the first year", 0, 365),
    annual_step: number("more leave each year", 0, 30),
    annual_max: number("the most annual leave", 0, 365),
    sick_days: number("the days of MC", 0, 365),
    hospital_days: number("the days of hospital leave", 0, 365),
  })
  .refine((s) => s.annual_max >= s.annual_first, { error: "The most annual leave cannot be less than in the first year.", path: ["annual_max"] })
  .refine((s) => s.saturday_hours === null || s.saturday_hours <= s.day_hours, { error: "A Saturday cannot have more normal hours than other days.", path: ["saturday_hours"] })
  // The same order always, so that the database can tell whether something changed.
  .transform((s) => Object.fromEntries(Object.keys(NEW_SETTINGS).map((k) => [k, s[k as keyof typeof s]])) as typeof s);

export const paySetSchema = z
  .object({
    id: z.uuid().optional(),
    name: text("name of the rule set", 80),
    note,
    basis: z.enum(["hour", "month"], "Choose whether it is paid by the hour or by the month."),
    settings: paySettingsSchema,
    lines: z.array(payLineSchema).min(1, "A rule set needs at least one rule.").max(60, "A rule set can have at most 60 rules."),
  })
  .superRefine((s, ctx) => {
    const seen = new Set<string>();
    for (const [i, l] of s.lines.entries()) {
      if (seen.has(l.name.toLowerCase())) ctx.addIssue({ code: "custom", message: `There are two rules with the name ${l.name}.`, path: ["lines", i, "name"] });
      seen.add(l.name.toLowerCase());
      // Hours in two rules of one kind of day would be paid twice. Extras may overlap.
      const twice = l.when === "Any day worked" || l.when === "Night shift" ? undefined : s.lines.slice(0, i).find((o) => o.when === l.when && o.pays !== "day" && l.pays !== "day" && o.from < (l.to ?? 24) && l.from < (o.to ?? 24));
      if (twice) ctx.addIssue({ code: "custom", message: `${twice.name} and ${l.name} both pay for some of the same hours.`, path: ["lines", i, "from"] });
    }
  });
export type PaySetInput = z.infer<typeof paySetSchema>;

/** Columns of the workers' file that a pay item cannot be called. */
export const WORKER_COLUMNS = [
  "Worker ID", "Name", "Rule set", "Pay from", "Rate", "OT", "Bonus", "Rest day", "Public holiday", "Minimum hours", "Weekly rest day", "CPF applies", "Cost group",
  "Started work on", "Annual leave days", "Leave year", "Carried over", "Annual leave used", "MC used", "Hospital leave used",
] as const;
export const plain = (s: string) => s.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, "");

export const payItemSchema = z.object({
  id: z.uuid().optional(),
  name: text("name of the pay item", 60)
    .refine((s) => plain(s) !== "", "Use letters in the name of the pay item.")
    .refine((s) => !WORKER_COLUMNS.some((c) => plain(c) === plain(s)), "The workers' file already has a column with this name. Choose another name."),
  kind: z.enum(["allowance", "deduction", "cost"], "Choose allowance, deduction or company cost."),
  unit: z.enum(["month", "day", "hour", "rate"], "Choose what the amount is for."),
  reduces: z.boolean(),
  is_active: z.boolean(),
}).transform((i) => ({ ...i, reduces: i.reduces && i.unit === "month" }));
export type PayItemInput = z.input<typeof payItemSchema>;

const ownRate = z.string().trim().refine((s) => readOwnRate(s) !== null, "Write a worker's own rate as 1.5x or as dollars, such as 24.50.").transform((s) => s.replace(/^\$\s*/, "").replace(/\s*[x×X]$/, "x"));
export const workerPaySchema = z.object({
  from_date: payDaySchema,
  set_id: z.uuid("Choose the rule set."),
  rate: number("the rate", 0.01, 100_000),
  own: z.partialRecord(z.enum(OWN_RATES), ownRate),
  items: z.record(z.uuid(), number("the amount", 0, 100_000)),
  min_hours: number("the minimum hours", 0, 400).nullable(),
  rest_day: z.enum(WEEKDAYS, "Choose the weekly rest day.").nullable(),
  cpf: z.boolean(),
  group_id: z.uuid("Choose a cost group from the list.").nullish().transform((g) => g ?? null),
});
/** What a cost group costs from a day on, in dollars by pay item. */
export const costGroupSchema = z.object({
  id: z.uuid().nullable(),
  name: text("name of the cost group", 80),
  from: payDaySchema,
  items: z.record(z.uuid(), number("the amount", 0, 100_000)).transform((items) => Object.fromEntries(Object.entries(items).filter(([, n]) => n > 0))),
});
export type CostGroupInput = z.input<typeof costGroupSchema>;

const firstOfMonth = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.").refine((m) => m >= FIRST_PAY_DAY.slice(0, 7), "Choose a month from December 2026.").transform((m) => `${m}-01`);
const someMoney = (label: string) => number(label, 0.01, 1_000_000).transform((n) => Math.round(n * 100) / 100);
const why = z.string().trim().max(300, "The reason is too long.");
export const adjustmentSchema = z
  .object({ id: z.uuid().nullable(), worker: z.uuid(), month: firstOfMonth, kind: z.enum(["Addition", "Advance", "Penalty", "Deduction", "CPF", "Company CPF"], "Choose what it is."), amount: someMoney("the amount"), reason: why })
  .refine((a) => a.kind === "CPF" || a.kind === "Company CPF" || a.reason !== "", { error: "Write the reason.", path: ["reason"] });
export type AdjustmentInput = z.input<typeof adjustmentSchema>;
export const loanSchema = z
  .object({ worker: z.uuid(), amount: someMoney("the loan"), monthly: someMoney("what is taken off each month"), from: firstOfMonth, reason: why.min(1, "Write the reason.") })
  .refine((l) => l.monthly <= l.amount, { error: "The part of each month cannot be more than the loan.", path: ["monthly"] });
export type LoanInput = z.input<typeof loanSchema>;
export type WorkerPayInput = z.infer<typeof workerPaySchema>;
const days = (label: string) => number(label, 0, 365);
export const workerLeaveSchema = z.object({
  joined_on: z.string().refine((d) => realDate(d) && d >= "1960" && d < "2100", "Enter the day that the worker started work."),
  annual_days: days("annual leave days").nullable(),
  opening_year: z.number().int().min(2026).max(2100),
  carried: days("days carried over"),
  annual_used: days("annual leave used"),
  sick_used: days("MC used"),
  hospital_used: days("hospital leave used"),
});
export type WorkerLeaveInput = z.infer<typeof workerLeaveSchema>;
export const workerPayRowSchema = z
  .object({ worker_id: z.uuid(), pay: workerPaySchema.nullable(), leave: workerLeaveSchema.nullable() })
  .refine((r) => r.pay || r.leave, "There is nothing to save.");
export type WorkerPayRow = z.infer<typeof workerPayRowSchema>;
