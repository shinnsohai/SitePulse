"use client";

import { usePathname } from "next/navigation";
import { useEffect } from "react";
import { askToSend, listWaiting, refreshOfflineCopy } from "@/lib/offline-client";

const REFRESH_MS = 10 * 60_000;
const SEND_MS = 30_000;
/** So that the worker can clock in first. */
const KEEP_AFTER_MS = 6000;
const STORE = "sitepulse-offline-";
const READY = "/worker/offline/ready";

let keeping = false;

/** Opens the offline page once, hidden, so that the phone keeps it with its files. See public/sw.js. */
async function keepPage(version: string, stopped: () => boolean) {
  const store = await caches.open(STORE + version);
  if (await store.match(READY)) return;
  await navigator.serviceWorker.ready;
  if (stopped() || keeping || !navigator.onLine) return;
  keeping = true;
  try {
    if (!(await openHidden(version)) || !(await store.match("/worker/offline"))) return; // tried again on the next visit
    await store.put(READY, new Response(""));
    for (const name of await caches.keys()) if (name.startsWith(STORE) && name !== STORE + version) await caches.delete(name);
  } finally {
    keeping = false;
  }
}

/** True when the page says that it has all its files. */
async function openHidden(version: string) {
  const frame = document.createElement("iframe");
  // Not display: none, or the browser would leave out the letters and pictures.
  frame.style.cssText = "position:fixed;left:0;bottom:0;width:1px;height:1px;border:0;opacity:0;pointer-events:none";
  frame.tabIndex = -1;
  frame.setAttribute("aria-hidden", "true");
  frame.src = `/worker/offline?keep=${encodeURIComponent(version)}`;
  const kept = await new Promise<boolean>((resolve) => {
    const answer = (event: MessageEvent) => event.source === frame.contentWindow && event.origin === location.origin && finish(event.data === "kept");
    const finish = (ok: boolean) => {
      window.removeEventListener("message", answer);
      clearTimeout(timer);
      resolve(ok);
    };
    const timer = setTimeout(() => finish(false), 120_000);
    window.addEventListener("message", answer);
    document.body.append(frame);
  });
  frame.remove();
  return kept;
}

/** Prepares the phone for having no internet, and sends the clockings that wait. Shows nothing. */
export function OfflineKeeper({ version }: { version: string }) {
  // Signing in or out moves to another page, and changes what the phone keeps.
  const pathname = usePathname();
  useEffect(() => {
    if (process.env.NODE_ENV !== "production" || window.parent !== window || !("serviceWorker" in navigator)) return;
    let stopped = false;
    const registered = navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
    const refresh = async () => {
      if (document.visibilityState === "hidden") return;
      void askToSend().catch(() => {});
      const copy = await refreshOfflineCopy();
      return copy && (copy.worker || copy.kiosk);
    };
    registered.catch((e) => console.error("This phone cannot work without internet", e));
    const first = refresh();
    const keep = setTimeout(async () => {
      if (await first) await registered.then(() => keepPage(version, () => stopped)).catch((e) => console.error("The offline page was not kept", e));
    }, KEEP_AFTER_MS);
    const again = setInterval(refresh, REFRESH_MS);
    const send = setInterval(async () => {
      if (navigator.onLine && (await listWaiting()).some((w) => !w.answer)) await askToSend();
    }, SEND_MS);
    window.addEventListener("online", refresh);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      stopped = true;
      clearTimeout(keep);
      clearInterval(again);
      clearInterval(send);
      window.removeEventListener("online", refresh);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [version, pathname]);
  return null;
}
