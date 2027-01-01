import "server-only";
import { jwtVerify, SignJWT } from "jose";
import { z } from "zod";
import { MAX_SHIFT_HOURS, OLDEST_DAYS, realTime } from "@/lib/late-clocking";
import { readPhoto, uploadPhoto } from "@/lib/attendance";
import { ALREADY_IN, NOT_IN, saveClocking, TRY_AGAIN } from "@/lib/clocking";
import type { Package, SubPackage } from "@/lib/database.types";
import { sgTimestamp } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { getKiosk, isKioskSession } from "@/lib/kiosk-session";
import type { LateAnswer, OfflineCopy, OpenRecord } from "@/lib/offline-types";
import { loadPackages } from "@/lib/reference-data";
import { createServiceClient } from "@/lib/supabase/service";
import { getTranslator } from "@/lib/i18n/server";
import { clockScope } from "@/lib/work-scope";
import { loadWorkerRosterSafely } from "@/lib/worker-roster";
import { getWorker, loadAnyWorker, signingKey } from "@/lib/worker-session";

// ---------------------------------------------------------------- what a phone keeps

/**
 * Lets a phone send clockings after its worker has signed out. It has no last day: how late they come is
 * checked with each one, and every clocking sent this way is marked.
 */
const ticket = (subject: string, kiosk?: string) =>
  new SignJWT(kiosk === undefined ? {} : { kiosk }).setProtectedHeader({ alg: "HS256" }).setSubject(subject).setAudience("offline").setIssuedAt().sign(signingKey());

type Lists = { packages: Package[]; subPackages: SubPackage[] };
type OpenLog = { id: string; worker_id: string; shift: OpenRecord["shift"]; package_id: string; sub_package_id: string; clock_in_at: string };
const openRecord = (log: OpenLog | undefined, { packages, subPackages }: Lists): OpenRecord | null =>
  log
    ? {
        shift: log.shift,
        packageName: packages.find((p) => p.id === log.package_id)?.name ?? "",
        subPackageName: subPackages.find((s) => s.id === log.sub_package_id)?.name ?? "",
        clockInAt: log.clock_in_at,
      }
    : null;

/** Everyone at work now, or one worker. */
function openLogs(workerId?: string) {
  const since = new Date(Date.now() - MAX_SHIFT_HOURS * 3_600_000).toISOString();
  return fetchAll<OpenLog>((afterId, limit) => {
    let query = createServiceClient().from("attendance_logs").select("id, worker_id, shift, package_id, sub_package_id, clock_in_at").is("clock_out_at", null).eq("missed_clock_out", false).gt("clock_in_at", since);
    if (workerId) query = query.eq("worker_id", workerId);
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
}

/** For whoever is signed in on this phone. A kiosk keeps names and Worker IDs, never a FIN. */
export async function offlineCopy(): Promise<OfflineCopy> {
  const [worker, kiosk, lists] = await Promise.all([getWorker(), getKiosk(), loadPackages()]);
  const mine = worker && !worker.must_change_pin ? worker : null;
  return {
    worker: mine && {
      ...clockScope(mine, lists.packages, lists.subPackages),
      ticket: await ticket(mine.id),
      id: mine.id,
      name: mine.full_name,
      code: mine.worker_code,
      hasFace: mine.face_descriptor !== null,
      openRecord: openRecord((await openLogs(mine.id))[0], lists),
      roster: await loadWorkerRosterSafely(mine.id, (await getTranslator()).language),
    },
    kiosk: kiosk && (await kioskCopy(kiosk, lists)),
    now: Date.now(),
  };
}

async function kioskCopy(kiosk: NonNullable<Awaited<ReturnType<typeof getKiosk>>>, lists: Lists) {
  const [people, open] = await Promise.all([
    fetchAll<{ id: string; worker_code: string; full_name: string; face_reference_url: string | null }>((afterId, limit) => {
      const query = createServiceClient().from("workers").select("id, worker_code, full_name, face_reference_url").eq("is_active", true);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    openLogs(),
  ]);
  const logs = new Map(open.map((l) => [l.worker_id, l]));
  return {
    ...clockScope({ packages: [], sub_packages: [] }, lists.packages.filter((p) => kiosk.packageIds.includes(p.id)), lists.subPackages.filter((s) => kiosk.packageIds.includes(s.package_id))),
    ticket: await ticket(kiosk.sessionId, kiosk.name),
    name: kiosk.name,
    people: people
      .map((w) => ({ id: w.id, code: w.worker_code, name: w.full_name, hasFace: w.face_reference_url !== null, openRecord: openRecord(logs.get(w.id), lists) }))
      .sort((a, b) => a.name.localeCompare(b.name)),
  };
}

// --------------------------------------------------------------------- what it sends

const sentSchema = z.object({
  key: z.uuid(),
  workerId: z.uuid(),
  type: z.enum(["in", "out"]),
  savedAt: z.coerce.number().int().positive(),
  sentAt: z.coerce.number().int().positive(),
  ahead: z.union([z.literal("").transform(() => null), z.coerce.number()]),
  jumped: z.enum(["yes", "no"]),
});

/** What an admin reads instead of the words for the worker. */
const FOR_ADMINS: Record<string, string> = {
  [ALREADY_IN]: "The worker was already clocked in at this time.",
  [NOT_IN]: "There is no open clock-in that this clock-out belongs to.",
  "Scan your face for enrolment first.": "The worker has no enrolled face to compare with.",
  "Choose your package and area again.": "The package or area no longer exists.",
};

const coordinate = (value: FormDataEntryValue | null, most: number) => {
  const n = Number(value || NaN);
  return Math.abs(n) <= most ? n : null;
};

/** Saves a clocking that a phone kept without internet. Throws when it should be sent again later. */
export async function receiveLate(form: FormData): Promise<LateAnswer> {
  const sent = sentSchema.safeParse(Object.fromEntries(["key", "workerId", "type", "savedAt", "sentAt", "ahead", "jumped"].map((k) => [k, form.get(k) ?? ""])));
  const pass = await jwtVerify(String(form.get("ticket") ?? ""), signingKey(), { audience: "offline" }).then((r) => r.payload, () => null);
  if (!sent.success || !pass?.sub) return { state: "refused" };
  const { key, workerId, type, savedAt, sentAt, ahead, jumped } = sent.data;
  const kiosk = typeof pass.kiosk === "string" ? { name: pass.kiosk } : undefined;
  if (!kiosk && pass.sub !== workerId) return { state: "refused" };

  const db = createServiceClient();
  const earlier = await earlierCopy(key);
  if (earlier) return earlier;

  const worker = await loadAnyWorker(workerId);
  if (!worker) return { state: "refused" };
  const now = Date.now();
  const late = realTime({ savedAt, sentAt, ahead, jumped: jumped === "yes" }, now);

  let problem: string | null = null;
  if (!worker.is_active) problem = "The worker is switched off.";
  else if (now - late.at.getTime() > OLDEST_DAYS * 24 * 3_600_000) problem = `It arrived more than ${OLDEST_DAYS} days late.`;
  else if (kiosk && !(await isKioskSession(pass.sub))) problem = "The kiosk phone was signed out before it sent this.";
  else {
    const result = await saveClocking(worker, form, kiosk, late);
    if (result.state === "saved") return { state: "saved" };
    if (result.state === "error" && result.error === TRY_AGAIN) {
      // An approved month refuses new times, however often they are sent.
      problem = await approvedMonth(worker.id, late.at);
      if (!problem) throw new Error("Could not save a late clocking");
    } else problem = result.state === "error" ? (FOR_ADMINS[result.error] ?? result.error) : "It could not be checked.";
  }

  // The same clocking, sent while the phone still had some signal, may have been saved meanwhile.
  const meanwhile = await earlierCopy(key);
  if (meanwhile) return meanwhile;

  const photo = await readPhoto(form.get("photo"));
  const path = `${worker.id}/held_${key}.jpg`;
  if (photo) await uploadPhoto(path, photo).catch((e) => console.error("The photo of a held clocking was not saved, or already was", e));
  const shift = form.get("shift");
  const added = await db.from("held_clockings").insert({
    key,
    worker_id: worker.id,
    side: type,
    at: late.at.toISOString(),
    reason: [problem, ...late.reasons.map((r) => `${r}.`)].join(" "),
    shift: shift === "Day" || shift === "Night" ? shift : null,
    package_name: String(form.get("packageName") ?? "").slice(0, 200) || null,
    sub_package_name: String(form.get("subPackageName") ?? "").slice(0, 200) || null,
    lat: coordinate(form.get("lat"), 90),
    lng: coordinate(form.get("lng"), 180),
    photo_url: photo && path,
    kiosk: kiosk?.name ?? null,
  });
  if (added.error && added.error.code !== "23505") throw new Error(`Could not keep a late clocking: ${added.error.message}`);
  return { state: "held" };
}

async function earlierCopy(key: string): Promise<LateAnswer | null> {
  const db = createServiceClient();
  const [logs, held] = await Promise.all([
    db.from("attendance_logs").select("id").or(`clock_in_key.eq.${key},clock_out_key.eq.${key}`).limit(1),
    db.from("held_clockings").select("id").eq("key", key).limit(1),
  ]);
  const error = logs.error ?? held.error;
  if (error) throw new Error(`Could not look for an earlier copy: ${error.message}`);
  return logs.data?.length ? { state: "saved" } : held.data?.length ? { state: "held" } : null;
}

async function approvedMonth(workerId: string, at: Date) {
  // A night shift may belong to the day before.
  const months = [at, new Date(at.getTime() - MAX_SHIFT_HOURS * 3_600_000)].map((d) => `${sgTimestamp(d.toISOString()).slice(0, 7)}-01`);
  const { data, error } = await createServiceClient().from("timecard_approvals").select("id").eq("worker_id", workerId).in("month", months).is("reopened_at", null).limit(1);
  if (error) throw new Error(`Could not look for an approved month: ${error.message}`);
  return data.length > 0 ? "The timecard of this month is already approved." : null;
}
