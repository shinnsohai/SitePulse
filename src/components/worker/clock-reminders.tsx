"use client";

import { Bell, BellRing, LoaderCircle } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { forgetReminderPhone, saveReminderPhone } from "@/app/worker/actions";
import { useTranslator } from "@/lib/i18n/client";

type State = "checking" | "unsupported" | "iphone" | "blocked" | "off" | "on";
type Setup = { publicKey: string; endpoints: string[] };

const LATER = "sitepulse_reminders_later";
const toBytes = (key: string) =>
  Uint8Array.from(atob(key.replace(/-/g, "+").replace(/_/g, "/").padEnd(Math.ceil(key.length / 4) * 4, "=")), (c) => c.charCodeAt(0));

async function readState(endpoints: string[]): Promise<State> {
  if (!("serviceWorker" in navigator && "PushManager" in window && "Notification" in window)) {
    // iPhones allow notifications only for an app that was opened from the home screen.
    const isApple = /iPhone|iPad/.test(navigator.userAgent) || (/Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1);
    return isApple ? "iphone" : "unsupported";
  }
  if (Notification.permission === "denied") return "blocked";
  const registration = await navigator.serviceWorker.getRegistration("/sw.js");
  const subscription = await registration?.pushManager.getSubscription();
  // On a shared phone it may belong to another worker.
  return subscription && Notification.permission === "granted" && endpoints.includes(subscription.endpoint) ? "on" : "off";
}

/** Lets a worker turn on the reminder to clock out for this phone. `offer` shows it only while there is something to do. */
export function ClockReminders({ setup, offer }: { setup: Setup; offer?: boolean }) {
  const { t, say } = useTranslator();
  const [state, setState] = useState<State>("checking");
  const [hidden, setHidden] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const known = setup.endpoints.join(" ");
  useEffect(() => {
    let current = true;
    readState(known.split(" "))
      .catch(() => "unsupported" as const)
      .then((found) => {
        if (!current) return;
        setState(found);
        try {
          setHidden(localStorage.getItem(LATER) !== null);
        } catch {
          // Private windows may keep nothing. Then it is offered again.
        }
      });
    return () => {
      current = false;
    };
  }, [known]);

  const turnOn = () =>
    start(async () => {
      setError(null);
      try {
        // First, because an iPhone asks only straight after a tap.
        const permission = await Notification.requestPermission();
        if (permission !== "granted") return setState(permission === "denied" ? "blocked" : "off");
        await navigator.serviceWorker.register("/sw.js", { updateViaCache: "none" });
        const registration = await navigator.serviceWorker.ready;
        await (await registration.pushManager.getSubscription())?.unsubscribe();
        const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: toBytes(setup.publicKey) });
        const result = await saveReminderPhone(subscription.toJSON());
        if (result.ok) return setState("on");
        await subscription.unsubscribe();
        setError(result.error);
      } catch (e) {
        console.error("Could not turn on reminders", e);
        setError("Could not turn on reminders. Check your connection and try again.");
      }
    });

  const turnOff = () =>
    start(async () => {
      setError(null);
      try {
        const registration = await navigator.serviceWorker.getRegistration("/sw.js");
        const subscription = await registration?.pushManager.getSubscription();
        const result = subscription ? await forgetReminderPhone(subscription.endpoint) : { ok: true as const };
        if (!result.ok) return setError(result.error);
        await subscription?.unsubscribe();
        setState("off");
      } catch {
        setError("No signal. Try again.");
      }
    });

  if (state === "checking") return null;
  if (offer && (hidden || (state !== "off" && state !== "iphone"))) return null;
  const Icon = state === "on" ? BellRing : Bell;
  return (
    <section aria-labelledby="reminders-title" className="space-y-3 rounded-xl border bg-card p-5">
      <h2 id="reminders-title" className="flex items-center gap-2 text-lg font-semibold">
        <Icon aria-hidden className="size-5 shrink-0" /> {t("Reminder to clock out")}
      </h2>
      <p className="text-base">
        {t(
          (
            {
              unsupported: "This browser cannot show reminders.",
              iphone: "On an iPhone, first add this app to your home screen: tap Share, then Add to Home Screen. Open it from there and sign in.",
              blocked: "Reminders are blocked on this phone. Allow notifications for this site in your phone settings.",
              off: "Get a message on this phone if you are still clocked in after 12 hours.",
              on: "Reminders are on for this phone. You get a message 12 and 14 hours after you clock in.",
            } as const
          )[state],
        )}
      </p>
      {error && <p role="alert" className="notice-bad">{say(error)}</p>}
      {(state === "off" || state === "on") && (
        <button type="button" disabled={pending} onClick={state === "off" ? turnOn : turnOff} className="btn-big w-full border-2 border-input bg-card">
          {pending && <LoaderCircle aria-hidden className="animate-spin" />} {t(state === "off" ? "Turn on" : "Turn off")}
        </button>
      )}
      {offer && (
        <button
          type="button"
          className="min-h-12 text-lg font-semibold underline underline-offset-4"
          onClick={() => {
            setHidden(true);
            try {
              localStorage.setItem(LATER, "1");
            } catch {
              // Then it is offered again next time.
            }
          }}
        >
          {t("Not now")}
        </button>
      )}
    </section>
  );
}
