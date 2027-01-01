import { z } from "zod";
import { number, payDaySchema, text } from "@/lib/pay-schema";

const dollars = (label: string) => number(label, 0, 10_000);
export const clientName = text("name of the client", 120);
/** Packages and rates name their client, so that one file can bring a new client with its rates. */
export const claimRateSchema = z.object({
  client: clientName,
  package_id: z.uuid().nullable(),
  role_id: z.uuid().nullable(),
  from_date: payDaySchema,
  nt: dollars("NT"),
  ot: dollars("OT").nullable(),
  bonus: dollars("Bonus").nullable(),
  sunday: dollars("Sunday").nullable(),
  holiday: dollars("public holiday").nullable(),
});
export type ClaimRateInput = z.infer<typeof claimRateSchema>;
export const claimsSchema = z.object({
  clients: z.array(z.object({ id: z.uuid().optional(), name: clientName })).max(500),
  packages: z.array(z.object({ package_id: z.uuid(), client: clientName.nullable() })).max(2000),
  rates: z.array(claimRateSchema).max(5000),
});
export type ClaimsInput = z.infer<typeof claimsSchema>;
