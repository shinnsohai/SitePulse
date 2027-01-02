import { z } from "zod";
import { isDate } from "@/lib/dates";
import { number, text } from "@/lib/pay-schema";

const optional = (max: number, label: string) => z.string().trim().max(max, `The ${label} is too long.`).nullable().transform((s) => s || null);
const day = (words: string) => z.string().refine((d) => isDate(d) && new Date(d).toISOString().startsWith(d) && d >= "2020" && d < "2100", words);
const times = (label: string) => number(label, 0.1, 10).nullable();
const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Write the time as 22:00.").nullable();
const amount = (label: string) => number(label, 0, 1_000_000_000);

export const clientName = text("name of the client", 120);
export const sheetName = text("name of the claim sheet", 120);
/** Lines name their sheet, and sheets their client, so that one file can bring new ones. */
export const claimLineSchema = z
  .object({
    id: z.uuid().optional(),
    sheet: sheetName,
    role_id: z.uuid().nullable(),
    name: optional(200, "description"),
    basis: z.enum(["day", "hour", "month", "fixed"], "Choose what the price is for."),
    price: number("the price", 0, 1_000_000),
    day_hours: number("the hours of a day", 0.5, 24),
    month_days: number("the days of a month", 1, 31).nullable(),
    ot_price: number("the overtime price", 0, 10_000).nullable(),
    sunday_times: times("Sunday"),
    holiday_times: times("public holiday"),
    night_times: times("night"),
    night_from: time,
    night_to: time,
    code: optional(60, "item code"),
    ot_code: optional(60, "overtime code"),
    ordered: amount("the ordered quantity").nullable(),
    ot_ordered: amount("the ordered overtime").nullable(),
    used_before: amount("what was used before"),
    ot_used_before: amount("the overtime used before"),
    from_date: day("Choose the day that the price starts."),
    to_date: day("Choose a real last day.").nullable(),
  })
  .refine((l) => l.basis !== "fixed" || l.name !== null, { error: "Write what the monthly charge is for.", path: ["name"] })
  .refine((l) => l.to_date === null || l.to_date >= l.from_date, { error: "The last day cannot be before the first day.", path: ["to_date"] })
  .refine((l) => [l.night_times, l.night_from, l.night_to].every((v) => v === null) || ([l.night_times, l.night_from, l.night_to].every((v) => v !== null) && l.night_from !== l.night_to), {
    error: "A night price needs how many times, and when the night starts and ends.", path: ["night_times"],
  })
  // What does not belong to the kind of price is not kept.
  .transform((l) => ({
    ...l,
    ...(l.basis !== "month" && { month_days: null }),
    ...(l.basis === "fixed" && { role_id: null, day_hours: 8, ot_price: null, sunday_times: null, holiday_times: null, night_times: null, night_from: null, night_to: null, ot_code: null, ot_ordered: null, ot_used_before: 0 }),
  }));
export type ClaimLineInput = z.output<typeof claimLineSchema>;
export const claimsSchema = z.object({
  clients: z.array(z.object({ id: z.uuid().optional(), name: clientName })).max(500),
  sheets: z.array(z.object({ id: z.uuid().optional(), name: sheetName, client: clientName })).max(500),
  packages: z.array(z.object({ package_id: z.uuid(), sheet: sheetName.nullable() })).max(2000),
  lines: z.array(claimLineSchema).max(5000),
});
export type ClaimsInput = z.output<typeof claimsSchema>;
