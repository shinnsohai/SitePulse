import "server-only";
import { randomUUID } from "node:crypto";
import { cookies, headers } from "next/headers";
import { z } from "zod";
import { describeDevice } from "@/lib/device-info";
import { createServiceClient } from "@/lib/supabase/service";

// Kept when the worker signs out, so the same phone is recognised next time.
const COOKIE = "sitepulse_device";
const MAX_AGE_S = 400 * 24 * 60 * 60; // the longest that browsers allow

const hintsSchema = z.object({
  model: z.string().trim().max(60).optional(),
  osVersion: z.string().max(20).optional(),
  touch: z.boolean().optional(),
  screen: z.string().max(20).optional(),
});

function parseHints(raw: FormDataEntryValue | null) {
  try {
    return hintsSchema.catch({}).parse(JSON.parse(String(raw || "{}")));
  } catch {
    return {};
  }
}

export type Device = { id: string; type: string; browser: string; screen: string | null; ip: string | null };

/** Reads which device sent this action, and gives its browser an ID if it has none. For Server Actions only. */
export async function identifyDevice(rawHints: FormDataEntryValue | null): Promise<Device> {
  const [store, sent] = await Promise.all([cookies(), headers()]);
  const known = z.uuid().safeParse(store.get(COOKIE)?.value);
  const id = known.success ? known.data : randomUUID();
  // Set again each time, so the ID lasts for as long as the phone is used.
  store.set(COOKIE, id, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/worker",
    maxAge: MAX_AGE_S,
  });
  const hints = parseHints(rawHints);
  const ip = sent.get("x-real-ip") ?? sent.get("x-forwarded-for")?.split(",")[0].trim();
  return { id, ...describeDevice(sent.get("user-agent") ?? "", hints), screen: hints.screen || null, ip: ip?.slice(0, 45) || null };
}

/** Remembers the device for this worker and raises any alert. A failure is logged and never stops the worker. */
export async function recordDevice(workerId: string, device: Device, clocking?: { logId: string; side: "in" | "out"; kiosk?: string; receivedAt?: string }) {
  const db = createServiceClient();
  const results = await Promise.all([
    // A kiosk is nobody's own phone.
    !clocking?.kiosk && db.rpc("record_device", { p_worker_id: workerId, p_device_id: device.id, p_label: `${device.type}, ${device.browser}` }),
    clocking &&
      db.from("clock_devices").insert({
        log_id: clocking.logId,
        side: clocking.side,
        device_id: device.id,
        device_type: device.type,
        browser: device.browser,
        screen: device.screen,
        ip: device.ip,
        ...(clocking.kiosk && { kiosk: clocking.kiosk }),
        ...(clocking.receivedAt && { received_at: clocking.receivedAt }),
      }),
  ]);
  // Supabase returns its errors, even when it cannot be reached, so nothing is thrown here.
  for (const result of results) if (result && result.error) console.error("Could not record the device", result.error);
}
