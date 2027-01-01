"use server";

import { compare } from "bcryptjs";
import { redirect } from "next/navigation";
import { z } from "zod";
import { getOpenRecord } from "@/lib/attendance";
import type { OpenRecord } from "@/lib/offline-types";
import { type ClockResult, saveClocking } from "@/lib/clocking";
import { identifyDevice } from "@/lib/device";
import { clearMatch, DESCRIPTOR_LENGTH } from "@/lib/face-match";
import { endKioskSession, getKiosk, startKioskSession } from "@/lib/kiosk-session";
import { sgDate } from "@/lib/dates";
import { getTranslator } from "@/lib/i18n/server";
import { loadPackages } from "@/lib/reference-data";
import { cardsToShow, type RosterCard, type RosterNow, withRoster } from "@/lib/roster";
import { createServiceClient } from "@/lib/supabase/service";
import { type ClockScope, clockScope } from "@/lib/work-scope";
import { loadWorkerRosterSafely, markRead } from "@/lib/worker-roster";
import { endWorkerSession, loadWorker } from "@/lib/worker-session";

const TRY_AGAIN = "Could not connect. Check the signal and try again.";
// Compared against when the ID is unknown, so both cases take equally long.
const DUMMY_HASH = "$2b$10$m72tsWu66j.VPD8kakEfFe3jOQaLeOJwi7K.6Wj9.idHO4hvSfVOW";

export async function loginKiosk(_: string | null, form: FormData): Promise<string | null> {
  const code = String(form.get("code") ?? "").trim().toUpperCase();
  const password = String(form.get("password") ?? "");
  if (!code || !password) return "Enter the Kiosk ID and password.";
  if (code.length > 30 || password.length > 72) return "Wrong Kiosk ID or password.";

  const db = createServiceClient();
  const { data, error } = await db.rpc("claim_kiosk_login", { p_code: code });
  if (error) {
    console.error("claim_kiosk_login failed", error);
    return TRY_AGAIN;
  }
  const attempt = data[0];
  if (attempt?.is_locked) return "Too many wrong passwords. Wait 15 minutes or ask an admin.";
  const matches = await compare(password, attempt?.pass_hash ?? DUMMY_HASH);
  if (!attempt || !matches) return "Wrong Kiosk ID or password.";

  const device = await identifyDevice(form.get("device"));
  const session = await db.rpc("start_kiosk_session", { p_kiosk: attempt.kiosk_id, p_device: device.id, p_label: `${device.type}, ${device.browser}` });
  if (session.error) {
    console.error("start_kiosk_session failed", session.error);
    return TRY_AGAIN;
  }
  await startKioskSession(session.data);
  // Nobody's own pages stay open on a phone that everyone uses.
  await endWorkerSession();
  redirect("/worker/kiosk");
}

export async function logoutKiosk() {
  await endKioskSession();
  redirect("/worker/kiosk/login");
}

/** For a worker who signed in on the kiosk phone and did not sign out. */
export async function closeWorkerPages() {
  await endWorkerSession();
}

export type KioskPerson = ClockScope & { id: string; code: string; name: string; hasFace: boolean; openRecord: OpenRecord | null; /** Not from the phone's own list. */ roster?: { cards: RosterCard[]; now: RosterNow } };
export type KioskAnswer<T> = ({ state: "ok" } & T) | { state: "signed-out" } | { state: "error"; error: string };

/** Everything a kiosk asks for starts with its own sign-in. */
async function onKiosk<T>(ask: (kiosk: NonNullable<Awaited<ReturnType<typeof getKiosk>>>) => Promise<T>): Promise<KioskAnswer<T>> {
  try {
    const kiosk = await getKiosk();
    return kiosk ? { state: "ok", ...(await ask(kiosk)) } : { state: "signed-out" };
  } catch (e) {
    console.error("The kiosk could not do this", e);
    return { state: "error", error: TRY_AGAIN };
  }
}

async function loadPerson(workerId: string, kioskPackages: string[]): Promise<KioskPerson | null> {
  const worker = await loadWorker(workerId);
  if (!worker) return null;
  const { language } = await getTranslator();
  const [open, { packages, subPackages }, roster] = await Promise.all([getOpenRecord(worker.id), loadPackages(), loadWorkerRosterSafely(worker.id, language)]);
  const scope = clockScope(worker, packages.filter((p) => kioskPackages.includes(p.id)), subPackages.filter((s) => kioskPackages.includes(s.package_id)));
  const at = new Date();
  const { now, ...choices } = withRoster(scope, roster, at);
  return {
    ...choices,
    roster: { cards: cardsToShow(roster.cards, sgDate(at)), now },
    id: worker.id,
    code: worker.worker_code,
    name: worker.full_name,
    hasFace: worker.face_descriptor !== null,
    openRecord: open && {
      shift: open.shift,
      packageName: packages.find((p) => p.id === open.package_id)?.name ?? "",
      subPackageName: subPackages.find((s) => s.id === open.sub_package_id)?.name ?? "",
      clockInAt: open.clock_in_at,
    },
  };
}

/** Who this face clearly belongs to, or nobody. */
export async function findByFace(descriptor: number[]): Promise<KioskAnswer<{ person: KioskPerson | null }>> {
  return onKiosk(async (kiosk) => {
    const face = z.array(z.number()).length(DESCRIPTOR_LENGTH).safeParse(descriptor);
    if (!face.success) return { person: null };
    const { data, error } = await createServiceClient().rpc("nearest_faces", { p_face: face.data });
    if (error) throw new Error(error.message);
    const workerId = clearMatch(data);
    return { person: workerId ? await loadPerson(workerId, kiosk.packageIds) : null };
  });
}

export type FoundName = { id: string; code: string; name: string };
const MOST_NAMES = 5;
/** Never says how a name was found, and never gives the FIN. */
export async function findByText(text: string): Promise<KioskAnswer<{ people: FoundName[]; more: boolean }>> {
  return onKiosk(async () => {
    const { data, error } = await createServiceClient().rpc("find_kiosk_workers", { p_query: String(text).slice(0, 80), p_limit: MOST_NAMES + 1 });
    if (error) throw new Error(error.message);
    return { people: data.slice(0, MOST_NAMES).map((w) => ({ id: w.id, code: w.worker_code, name: w.full_name })), more: data.length > MOST_NAMES };
  });
}

/** A chosen worker, with whether they are at work now. */
export async function openPerson(workerId: string): Promise<KioskAnswer<{ person: KioskPerson | null }>> {
  return onKiosk(async (kiosk) => ({ person: z.uuid().safeParse(workerId).success ? await loadPerson(workerId, kiosk.packageIds) : null }));
}

const daysSchema = z.array(z.object({ day: z.iso.date(), publishedAt: z.string().max(40) })).min(1).max(40);
/** The person as they are now, and whether the roster was still the one on the screen. Admins see that it was read on this kiosk. */
export async function readRosterHere(workerId: string, days: RosterCard["days"]): Promise<KioskAnswer<{ person: KioskPerson | null; current: boolean }>> {
  return onKiosk(async (kiosk) => {
    const id = z.uuid().parse(workerId);
    const current = await markRead(id, daysSchema.parse(days), kiosk.name);
    return { person: await loadPerson(id, kiosk.packageIds), current };
  });
}

/** The face is checked against this worker again, so a wrong choice is asked about and flagged. */
export async function submitKioskClock(workerId: string, form: FormData): Promise<ClockResult | { state: "signed-out" }> {
  const answer = await onKiosk(async (kiosk) => {
    const worker = z.uuid().safeParse(workerId).success ? await loadWorker(workerId) : null;
    return { result: worker ? await saveClocking(worker, form, kiosk) : ({ state: "error", error: "This worker cannot clock in. Ask your supervisor." } as const) };
  });
  return answer.state === "ok" ? answer.result : answer;
}
