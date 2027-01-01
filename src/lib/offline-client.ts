// Browser only. What the phone keeps to clock without internet, and the clockings that wait to be sent.
import { useEffect, useEffectEvent, useState } from "react";
import type { KioskCopy, LateAnswer, OfflineCopy, OpenRecord, WorkerCopy } from "@/lib/offline-types";

const URL_ = "/worker/clockings";
const CLOCK_MAY_DIFFER_MS = 5 * 60_000;

/** One clocking that waits. `fields` is what public/sw.js sends, with the photo. */
export type Waiting = {
  key: string;
  workerId: string;
  name: string;
  type: "in" | "out";
  /** By the phone's clock, in milliseconds. */
  savedAt: number;
  record: Omit<OpenRecord, "clockInAt">;
  fields: Record<string, string>;
  photo: ArrayBuffer;
  /** Given by the server, when it did not simply save it. */
  answer?: Exclude<LateAnswer["state"], "saved">;
};

// ----------------------------------------------------------------- the phone's store

const done = <T = unknown>(request: Pick<IDBRequest<T>, "result" | "error"> & { onsuccess: unknown; onerror: unknown }) =>
  new Promise<T>((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });

/** The same stores as in public/sw.js. */
async function openStore(name: "waiting" | "copy", mode: IDBTransactionMode) {
  const opening = indexedDB.open("sitepulse", 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore("waiting", { keyPath: "key" });
    opening.result.createObjectStore("copy");
  };
  const db = await done(opening);
  const transaction = db.transaction(name, mode);
  transaction.oncomplete = transaction.onabort = () => db.close();
  return transaction.objectStore(name);
}

const tell = () => {
  const channel = new BroadcastChannel("sitepulse");
  channel.postMessage("changed");
  channel.close();
};

/** Oldest first. Empty too where the browser keeps nothing, such as in a private window. */
export async function listWaiting(): Promise<Waiting[]> {
  try {
    const all = await done<Waiting[]>((await openStore("waiting", "readonly")).getAll());
    return all.sort((a, b) => a.savedAt - b.savedAt);
  } catch {
    return [];
  }
}

export async function forgetWaiting(key: string) {
  await done((await openStore("waiting", "readwrite")).delete(key));
  tell();
}

type Copies = { worker: WorkerCopy; kiosk: KioskCopy };
export async function readCopy<K extends keyof Copies>(who: K): Promise<Copies[K] | null> {
  try {
    return (await done<Copies[K] | undefined>((await openStore("copy", "readonly")).get(who))) ?? null;
  } catch {
    return null;
  }
}

// ------------------------------------------------------------------ the phone's clock

/** `ahead`: how far the server's clock was ahead. `seen`: the latest time the phone has shown since. */
type Clock = { ahead: number; seen: number };
/** For the time of a clocking. */
export const phoneNow = () => Date.now();
const start = { clock: Date.now(), steady: typeof performance === "undefined" ? 0 : performance.now() };

/** The clock went back while this page was open. Forward says nothing: a sleeping phone may stop the steady count. */
const wentBack = () => Date.now() - start.clock < performance.now() - start.steady - CLOCK_MAY_DIFFER_MS;

// --------------------------------------------------------------------- with internet

/** Gets what this phone needs for when it has no internet, and forgets whoever is signed out. Never fails. */
export async function refreshOfflineCopy(): Promise<OfflineCopy | null> {
  try {
    const response = await fetch(URL_, { cache: "no-store", signal: AbortSignal.timeout(30_000) });
    if (!response.ok) return null;
    const copy: OfflineCopy = await response.json();
    const store = await openStore("copy", "readwrite");
    await Promise.all([
      done(copy.worker ? store.put(copy.worker, "worker") : store.delete("worker")),
      done(copy.kiosk ? store.put(copy.kiosk, "kiosk") : store.delete("kiosk")),
      done(store.put({ ahead: copy.now - Date.now(), seen: Date.now() } satisfies Clock, "clock")),
    ]);
    return copy;
  } catch {
    return null;
  }
}

export async function askToSend() {
  if (!("serviceWorker" in navigator)) return;
  const registration = await navigator.serviceWorker.getRegistration("/sw.js");
  registration?.active?.postMessage("send");
}

async function isBack() {
  try {
    return (await fetch(`${URL_}?ping`, { cache: "no-store", signal: AbortSignal.timeout(5000) })).ok;
  } catch {
    return false;
  }
}

/** Calls `onBack` once the internet is back, while `looking`. */
export function useBackOnline(looking: boolean, onBack: () => void) {
  const back = useEffectEvent(onBack);
  useEffect(() => {
    if (!looking) return;
    let stopped = false;
    const look = async () => {
      if ((await isBack()) && !stopped) back();
    };
    void look();
    const timer = setInterval(look, 15_000);
    window.addEventListener("online", look);
    return () => {
      stopped = true;
      clearInterval(timer);
      window.removeEventListener("online", look);
    };
  }, [looking]);
}

// ------------------------------------------------------------------ without internet

/** Gives up on a server that does not answer. It may still have saved it: the same key keeps that from counting twice. */
export function withinTime<T>(answer: Promise<T>, ms = 25_000): Promise<T> {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([answer, new Promise<never>((_, stop) => (timer = setTimeout(() => stop(new Error("No answer")), ms)))]).finally(() => clearTimeout(timer));
}

type Clocking = { form: FormData; who: "worker" | "kiosk"; worker: { id: string; name: string }; record: Waiting["record"]; savedAt: number; gpsAt?: number };

/** Keeps a clocking on the phone until it can be sent. False when this phone cannot. */
export async function keepClocking({ form, who, worker, record, savedAt, gpsAt }: Clocking): Promise<boolean> {
  try {
    const copy = await readCopy(who);
    const photo = form.get("photo");
    if (!copy || !(photo instanceof Blob) || (who === "worker" && (copy as WorkerCopy).id !== worker.id)) return false;
    const bytes = await photo.arrayBuffer();
    const clocks = await openStore("copy", "readwrite");
    const clock = await done<Clock | undefined>(clocks.get("clock"));
    // GPS has a clock of its own on some phones. A day or more apart is a fault in the phone, not a changed clock.
    const fromGps = gpsAt === undefined ? 0 : Math.abs(gpsAt - savedAt);
    const jumped = wentBack() || (clock !== undefined && savedAt < clock.seen - CLOCK_MAY_DIFFER_MS) || (fromGps > CLOCK_MAY_DIFFER_MS && fromGps < 24 * 3_600_000);
    if (clock) await done(clocks.put({ ...clock, seen: Math.max(clock.seen, savedAt) }, "clock"));
    const type = form.get("type") === "out" ? "out" : "in";
    const fields: Record<string, string> = {};
    for (const [name, value] of form) if (typeof value === "string") fields[name] = value;
    const entry: Waiting = {
      key: fields.key,
      workerId: worker.id,
      name: worker.name,
      type,
      savedAt,
      record,
      photo: bytes,
      fields: {
        ...fields,
        // Unknown for a clock-out without a known clock-in.
        shift: record.packageName ? record.shift : "",
        packageName: record.packageName,
        subPackageName: record.subPackageName,
        ticket: copy.ticket,
        workerId: worker.id,
        savedAt: String(savedAt),
        ahead: clock ? String(clock.ahead) : "",
        jumped: jumped ? "yes" : "no",
      },
    };
    await done((await openStore("waiting", "readwrite")).put(entry));
    tell();
  } catch (e) {
    console.error("Could not keep the clocking on this phone", e);
    return false;
  }
  // It is kept by now. The rest only helps it on its way.
  void navigator.storage?.persist?.().catch(() => {});
  void askToSend().catch(() => {});
  void navigator.serviceWorker?.ready
    .then((r) => (r as ServiceWorkerRegistration & { sync?: { register: (tag: string) => Promise<void> } }).sync?.register("send"))
    .catch(() => {});
  return true;
}

/** A clock-out for a shift that this phone knows nothing about. */
export const UNKNOWN_RECORD: OpenRecord = { shift: "Day", packageName: "", subPackageName: "", clockInAt: "" };

/** What the server said, changed by the clockings that it has not received yet. */
export function recordNow(known: OpenRecord | null, waiting: Waiting[], workerId: string): OpenRecord | null {
  const last = waiting.filter((w) => w.workerId === workerId && !w.answer).at(-1);
  if (!last) return known;
  return last.type === "out" ? null : { ...last.record, clockInAt: new Date(last.savedAt).toISOString() };
}

/** The clockings on this phone that were not simply saved. `onSent` runs when one has reached the server. */
export function useWaiting(onSent: () => void): Waiting[] {
  const [waiting, setWaiting] = useState<Waiting[]>([]);
  const sent = useEffectEvent((now: Waiting[]) => {
    const left = (list: Waiting[]) => list.filter((w) => !w.answer).length;
    if (left(now) < left(waiting)) onSent();
    setWaiting(now);
  });
  useEffect(() => {
    if (!("indexedDB" in window)) return;
    let stopped = false;
    const load = () => void listWaiting().then((list) => !stopped && sent(list));
    load();
    const channel = new BroadcastChannel("sitepulse");
    channel.onmessage = load;
    return () => {
      stopped = true;
      channel.close();
    };
  }, []);
  return waiting;
}

/** By a part of the name or the start of the Worker ID, as find_kiosk_workers in migration 027. The phone has no FINs. */
export function searchPeople(people: KioskCopy["people"], text: string, limit: number) {
  const words = text.trim().toLowerCase().replace(/\s+/g, " ");
  const found = words.length < 3 ? [] : people.filter((p) => p.name.toLowerCase().includes(words) || p.code.toLowerCase().startsWith(words));
  return { people: found.slice(0, limit), more: found.length > limit };
}
