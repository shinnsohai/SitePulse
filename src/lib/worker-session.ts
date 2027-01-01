import "server-only";
import { createHash } from "node:crypto";
import { jwtVerify, SignJWT } from "jose";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { supabaseServiceKey } from "@/lib/env";
import { createServiceClient } from "@/lib/supabase/service";

const COOKIE = "sitepulse_worker";
const MAX_AGE_S = 16 * 60 * 60; // covers one long shift

export function signingKey() {
  const secret = process.env.WORKER_SESSION_SECRET || `sitepulse-worker:${supabaseServiceKey()}`;
  return createHash("sha256").update(secret).digest();
}

export async function startWorkerSession(workerId: string) {
  const token = await new SignJWT({})
    .setProtectedHeader({ alg: "HS256" })
    .setSubject(workerId)
    .setAudience("worker")
    .setIssuedAt()
    .setExpirationTime(`${MAX_AGE_S}s`)
    .sign(signingKey());
  (await cookies()).set(COOKIE, token, {
    httpOnly: true,
    secure: process.env.NODE_ENV === "production",
    sameSite: "lax",
    path: "/worker",
    maxAge: MAX_AGE_S,
  });
}

export async function endWorkerSession() {
  (await cookies()).delete({ name: COOKIE, path: "/worker" });
}

/** Reads the worker fresh each request, so deactivation takes effect at once. */
export const getWorker = cache(async () => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  let workerId: string | undefined;
  try {
    const { payload } = await jwtVerify(token, signingKey(), { audience: "worker" });
    workerId = payload.sub;
  } catch {
    return null;
  }
  return workerId ? loadWorker(workerId) : null;
});

/** Also one who is switched off, whose last clocking may still arrive. */
export async function loadAnyWorker(workerId: string) {
  const { data, error } = await createServiceClient()
    .from("workers")
    .select("id, worker_code, full_name, trade, packages, sub_packages, face_descriptor, face_reference_url, must_change_pin, pin_changed_at, is_active")
    .eq("id", workerId)
    .maybeSingle();
  if (error) throw new Error(`Could not load worker: ${error.message}`);
  return data;
}

/** What signing in and clocking need to know, or null for someone who is switched off. */
export async function loadWorker(workerId: string) {
  const found = await loadAnyWorker(workerId);
  return found?.is_active ? found : null;
}
export type SignedInWorker = NonNullable<Awaited<ReturnType<typeof loadWorker>>>;

export async function requireWorker() {
  const worker = await getWorker();
  if (!worker) redirect("/worker/login");
  if (worker.must_change_pin) redirect("/worker/pin");
  return worker;
}
