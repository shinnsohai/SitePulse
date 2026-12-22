import { z } from "zod";

const text = (label: string, max: number) =>
  z.string().trim().min(1, `Enter the ${label}.`).max(max, `The ${label} is too long.`);
const code = (label: string) => text(label, 40).transform((s) => s.toUpperCase());

export const pinSchema = z
  .string()
  .trim()
  .regex(/^\d{4,8}$/, "The PIN must be 4 to 8 digits.");

export const workerSchema = z.object({
  worker_code: code("Worker ID"),
  full_name: text("full name", 120),
  trade: z.string().trim().min(1, "Choose a trade.").max(80, "The trade is too long."),
  pin: pinSchema,
});
export type WorkerInput = z.input<typeof workerSchema>;

export const tradeSchema = text("trade", 80);

const coordinate = (label: string, limit: number) =>
  z
    .string()
    .trim()
    .transform((s) => (s === "" ? null : Number(s)))
    .refine((n) => n === null || Math.abs(n) <= limit, `Enter a valid ${label}.`);

export const packageSchema = z
  .object({
    code: code("package code"),
    name: text("package name", 120),
    site_lat: coordinate("latitude", 90),
    site_lng: coordinate("longitude", 180),
    geofence_radius_m: z.coerce
      .number()
      .int("Enter the radius in whole metres.")
      .min(10, "The radius must be at least 10 m.")
      .max(50_000, "The radius must be 50,000 m or less."),
  })
  .refine((p) => (p.site_lat === null) === (p.site_lng === null), "Enter both latitude and longitude, or neither.");

export const subPackageSchema = z.object({
  code: code("sub-package code"),
  name: text("sub-package name", 120),
});
