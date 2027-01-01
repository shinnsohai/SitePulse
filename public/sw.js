// Shows the reminder to clock out and news about the roster, opens the clock page without internet, and sends the clockings that waited.
self.addEventListener("push", (event) => {
  let message = {};
  try {
    message = event.data.json();
  } catch {
    // iPhones stop delivering to an app that receives a message and shows nothing.
  }
  event.waitUntil(
    self.registration.showNotification(message.title || "Site Pulse", {
      body: message.body,
      lang: message.lang,
      icon: "/icon-192.png",
      tag: message.tag || "clock-out", // a newer message takes the place of an older one of its kind
      renotify: true,
    }),
  );
});

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  event.waitUntil(
    self.clients.matchAll({ type: "window" }).then(async (windows) => {
      const open = windows.find((w) => new URL(w.url).pathname.startsWith("/worker"));
      if (!open) return self.clients.openWindow("/worker");
      await open.focus();
      return open.navigate("/worker").catch(() => undefined);
    }),
  );
});

// ------------------------------------------------------------- working without internet
// Keeps one page, /worker/offline, with its files, and opens it when a worker page cannot load.
// src/components/worker/offline-keeper.tsx opens that page once, hidden, with ?keep=VERSION, to fill the store.

const OFFLINE_PAGE = "/worker/offline";
const STORE = "sitepulse-offline-";
/** A page that takes longer than this counts as no internet. */
const PAGE_WAIT_MS = 12_000;

self.addEventListener("install", () => self.skipWaiting());

const versionIn = (url) => new URL(url).searchParams.get("keep");
const fetchAndKeep = async (event, request, version, key = request) => {
  const response = await fetch(request);
  if (response.ok) {
    const copy = response.clone();
    event.waitUntil(caches.open(STORE + version).then((store) => store.put(key, copy)));
  }
  return response;
};

async function openPage(event, url) {
  if (url.pathname === OFFLINE_PAGE) {
    const version = versionIn(url);
    if (version) return fetchAndKeep(event, event.request, version, OFFLINE_PAGE);
    return (await caches.match(OFFLINE_PAGE)) ?? fetch(event.request);
  }
  const network = fetch(event.request);
  network.catch(() => {}); // it may fail after the wait is over
  try {
    return await Promise.race([network, new Promise((_, stop) => setTimeout(() => stop(new Error("No answer")), PAGE_WAIT_MS))]);
  } catch {
    if (!(await caches.match(OFFLINE_PAGE))) return network;
    return Response.redirect(OFFLINE_PAGE + (/^(\/worker)?\/kiosk/.test(url.pathname) ? "?kiosk" : ""));
  }
}

async function openFile(event) {
  const client = event.clientId ? await self.clients.get(event.clientId) : undefined;
  const page = client && new URL(client.url);
  const version = page?.pathname === OFFLINE_PAGE ? versionIn(page) : null;
  if (!version) return (await caches.match(event.request)) ?? fetch(event.request);
  return (await (await caches.open(STORE + version)).match(event.request)) ?? fetchAndKeep(event, event.request, version);
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== self.location.origin) return;
  if (request.mode === "navigate") {
    if (/^\/(worker|kiosk)(\/|$)/.test(url.pathname)) event.respondWith(openPage(event, url));
  } else if (/^\/(_next\/static\/|_next\/image$|models\/)/.test(url.pathname)) event.respondWith(openFile(event));
});

// ---------------------------------------------------- clockings that wait to be sent
// Written by src/lib/offline-client.ts. Sent from here, so that Android can send them while the app is closed.

const SEND_URL = "/worker/clockings";
const channel = new BroadcastChannel("sitepulse");

const done = (request) =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
/** The same stores as in src/lib/offline-client.ts. */
const openStore = async (name, mode) => {
  const opening = indexedDB.open("sitepulse", 1);
  opening.onupgradeneeded = () => {
    opening.result.createObjectStore("waiting", { keyPath: "key" });
    opening.result.createObjectStore("copy");
  };
  const db = await done(opening);
  const transaction = db.transaction(name, mode);
  transaction.oncomplete = transaction.onabort = () => db.close();
  return transaction.objectStore(name);
};

async function sendOne(entry) {
  const form = new FormData();
  for (const [name, value] of Object.entries(entry.fields)) form.set(name, value);
  form.set("photo", new Blob([entry.photo], { type: "image/jpeg" }), "photo.jpg");
  form.set("sentAt", String(Date.now()));
  const response = await fetch(SEND_URL, { method: "POST", body: form, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`Answer ${response.status}`);
  return (await response.json()).state;
}

async function sendWaiting() {
  const entries = (await done((await openStore("waiting", "readonly")).getAll())).filter((e) => !e.answer).sort((a, b) => a.savedAt - b.savedAt);
  // A clock-out must not overtake the clock-in before it.
  const stuck = new Set();
  let sent = 0;
  for (const entry of entries) {
    if (stuck.has(entry.workerId)) continue;
    try {
      const answer = await sendOne(entry);
      const store = await openStore("waiting", "readwrite");
      if (answer === "saved") await done(store.delete(entry.key));
      else if (answer === "held" || answer === "refused") await done(store.put({ ...entry, answer }));
      else throw new Error("Unknown answer");
      sent++;
    } catch {
      stuck.add(entry.workerId);
    }
  }
  if (sent > 0) {
    await keepNewCopy().catch(() => {});
    channel.postMessage("changed");
  }
  if (stuck.size > 0) throw new Error("Some clockings are still waiting");
}

/** Who is at work has changed. */
async function keepNewCopy() {
  const response = await fetch(SEND_URL, { cache: "no-store" });
  if (!response.ok) return;
  const copy = await response.json();
  const store = await openStore("copy", "readwrite");
  await Promise.all(["worker", "kiosk"].map((who) => done(copy[who] ? store.put(copy[who], who) : store.delete(who))));
}

let sending = null;
const sendOnce = () => (sending ??= sendWaiting().finally(() => (sending = null)));
self.addEventListener("message", (event) => {
  if (event.data === "send") event.waitUntil(sendOnce().catch(() => {}));
});
// Android only. It tries again by itself after a failure.
self.addEventListener("sync", (event) => {
  if (event.tag === "send") event.waitUntil(sendOnce());
});
