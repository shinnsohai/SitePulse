import "server-only";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { formatTime } from "@/lib/dates";
import { offeredLanguages } from "@/lib/i18n/server";
import { PHRASES } from "@/lib/i18n/phrases";
import { createTranslator } from "@/lib/i18n/translator";
import { deliver } from "@/lib/reminders";
import { createServiceClient } from "@/lib/supabase/service";

type Keys = { publicKey: string; privateKey: string };
let known: Keys | null = null; // they never change

/** Made once, the first time they are needed, and kept where only this server can read them. */
async function pushKeys(): Promise<Keys> {
  if (known) return known;
  const db = createServiceClient();
  const load = async () => {
    const { data, error } = await db.from("app_settings").select("push_public_key, push_private_key").single();
    if (error) throw new Error(`Could not load the notification keys: ${error.message}`);
    return data.push_public_key && data.push_private_key
      ? { publicKey: data.push_public_key, privateKey: data.push_private_key }
      : null;
  };
  const saved = await load();
  if (saved) return (known = saved);
  const made = generateVAPIDKeys();
  // If two requests get here at once, the first one counts.
  const { error } = await db
    .from("app_settings")
    .update({ push_public_key: made.publicKey, push_private_key: made.privateKey })
    .eq("only_row", true)
    .is("push_public_key", null);
  if (error) throw new Error(`Could not save the notification keys: ${error.message}`);
  known = await load();
  if (!known) throw new Error("The notification keys were not saved.");
  return known;
}

/** What the clock-out reminder card needs. Null if it cannot load: reminders must never stop anyone from clocking in. */
export async function loadReminderSetup(workerId: string): Promise<{ publicKey: string; endpoints: string[] } | null> {
  try {
    const [{ publicKey }, phones] = await Promise.all([
      pushKeys(),
      createServiceClient().from("push_subscriptions").select("endpoint").eq("worker_id", workerId),
    ]);
    if (phones.error) throw new Error(phones.error.message);
    return { publicKey, endpoints: phones.data.map((p) => p.endpoint) };
  } catch (error) {
    console.error("Could not load the reminder setup", error);
    return null;
  }
}

/** Reminds everyone who is due. `origin`, an https address, tells the phone companies who is sending. */
export async function sendClockReminders(origin: string): Promise<number> {
  const db = createServiceClient();
  const keys = await pushKeys();
  const { data: due, error } = await db.rpc("claim_clock_reminders");
  if (error) throw new Error(`Could not find who to remind: ${error.message}`);
  if (due.length === 0) return 0;

  const { sent, failed, gone, missed } = await deliver(due, (phone) => {
    const language = offeredLanguages().find((l) => l === phone.language) ?? "en";
    const { t } = createTranslator(
      language,
      language === "en" ? {} : Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p[language]])),
    );
    return sendNotification(
      { endpoint: phone.endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } },
      JSON.stringify({
        title: t("You are still clocked in"),
        body: t("You clocked in at {time}. Clock out if you have finished work.", { time: formatTime(phone.clock_in_at) }),
        lang: language,
      }),
      {
        vapidDetails: { subject: origin, ...keys },
        TTL: 2 * 60 * 60, // later than this, the next reminder or the missed clock-out has taken its place
        urgency: "high",
        timeout: 10_000,
      },
    );
  });
  const cleaned = await Promise.all([
    ...(gone.length ? [db.from("push_subscriptions").delete().in("endpoint", gone)] : []),
    // Not sent after all, so the next run tries again.
    ...missed.map((m) => db.from("clock_reminders").delete().eq("log_id", m.log_id).eq("hours", m.hours)),
  ]);
  for (const result of cleaned) if (result.error) console.error("Could not tidy up after the reminders", result.error);
  // One phone can fail by itself. When all do, something is wrong here, and the job must not look healthy.
  if (sent === 0 && failed > 0) throw new Error(`None of ${failed} reminders could be sent.`);
  return sent;
}
