import "server-only";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { createServiceClient } from "@/lib/supabase/service";
import { signingKey } from "@/lib/worker-session";

const COOKIE = "sitepulse_kiosk";
const MAX_AGE_S = 400 * 24 * 60 * 60; // the longest that browsers allow

export async function startKioskSession(sessionId: string) {
  const token = await new SignJWT({}).setProtectedHeader({ alg: "HS256" }).setSubject(sessionId).setAudience("kiosk").setIssuedAt().sign(signingKey());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/worker",
    maxAge: MAX_AGE_S,
  });
}

/** Signs out this phone only. */
export async function endKioskSession() {
  const sessionId = await readSession();
  (await cookies()).delete({ name: COOKIE, path: "/worker" });
  if (!sessionId) return;
  const { error } = await createServiceClient().from("kiosk_phones").delete().eq("session_id", sessionId);
  if (error) console.error("Could not sign out the kiosk phone", error);
}

async function readSession(): Promise<string | null> {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  try {
    return (await jwtVerify(token, signingKey(), { audience: "kiosk" })).payload.sub ?? null;
  } catch {
    return null;
  }
}

/**
 * The kiosk that this phone is signed in to, or null. Read fresh each time, so that switching it off,
 * a new password and other packages count at once. Also notes that the phone is in use.
 */
export const getKiosk = cache(async () => {
  const sessionId = await readSession();
  if (!sessionId) return null;
  const db = createServiceClient();
  const phone = await db.from("kiosk_phones").update({ last_used_at: new Date().toISOString() }).eq("session_id", sessionId).select("kiosk_id").maybeSingle();
  if (phone.error) throw new Error(`Could not load the kiosk: ${phone.error.message}`);
  if (!phone.data) return null;
  const [kiosk, held] = await Promise.all([
    db.from("kiosks").select("id, name").eq("id", phone.data.kiosk_id).eq("is_active", true).maybeSingle(),
    db.from("kiosk_packages").select("package_id").eq("kiosk_id", phone.data.kiosk_id),
  ]);
  const error = kiosk.error ?? held.error;
  if (error) throw new Error(`Could not load the kiosk: ${error.message}`);
  return kiosk.data && { ...kiosk.data, sessionId, packageIds: (held.data ?? []).map((p) => p.package_id) };
});

/** Whether the phone is still signed in, for a clocking it made earlier. */
export async function isKioskSession(sessionId: string) {
  const db = createServiceClient();
  const phone = await db.from("kiosk_phones").select("kiosk_id").eq("session_id", sessionId).maybeSingle();
  if (phone.error) throw new Error(`Could not load the kiosk: ${phone.error.message}`);
  return phone.data !== null;
}

export async function requireKiosk() {
  const kiosk = await getKiosk();
  if (!kiosk) redirect("/worker/kiosk/login");
  return kiosk;
}
