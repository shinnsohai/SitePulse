// Shows the reminder to clock out. It keeps no pages for offline use.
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
      tag: "clock-out", // the second reminder takes the place of the first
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
