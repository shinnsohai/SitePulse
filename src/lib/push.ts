import "server-only";
import { generateVAPIDKeys, sendNotification } from "web-push";
import { formatTime } from "@/lib/dates";
import { PHRASES } from "@/lib/i18n/phrases";
import { createTranslator, LANGUAGE_CODES, type Translator } from "@/lib/i18n/translator";
import { deliver, sendEach } from "@/lib/reminders";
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

type Phone = { endpoint: string; p256dh: string; auth: string; language: string };
type Message = { title: string; body: string; tag?: string };
/** Sends one message in the language of the phone. It is given up after `hours`. */
function sendTo(phone: Phone, { origin, keys, hours }: { origin: string; keys: Keys; hours: number }, write: (translator: Translator) => Message) {
  const language = LANGUAGE_CODES.find((l) => l === phone.language) ?? "en";
  const translator = createTranslator(
    language,
    language === "en" ? {} : Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p[language]])),
  );
  return sendNotification(
    { endpoint: phone.endpoint, keys: { p256dh: phone.p256dh, auth: phone.auth } },
    JSON.stringify({ ...write(translator), lang: language }),
    { vapidDetails: { subject: origin, ...keys }, TTL: hours * 60 * 60, urgency: "high", timeout: 10_000 },
  );
}

/** Sends a message to every phone of these workers. Those without notifications see the news in the app. */
async function tellWorkers(ids: string[], origin: string, write: (workerId: string, translator: Translator) => Message) {
  const db = createServiceClient();
  const workers = [...new Set(ids)];
  // In parts, since the names of all workers do not fit in one address.
  const parts = Array.from({ length: Math.ceil(workers.length / 100) }, (_, i) => workers.slice(i * 100, (i + 1) * 100));
  const [keys, ...found] = await Promise.all([
    pushKeys(),
    ...parts.map((part) => db.from("push_subscriptions").select("endpoint, worker_id, p256dh, auth, language").in("worker_id", part)),
  ]);
  const phones = found.flatMap(({ data, error }) => {
    if (error) throw new Error(`Could not find the phones: ${error.message}`);
    return data;
  });
  const results = await sendEach(phones, (phone) => sendTo(phone, { origin, keys, hours: 12 }, (translator) => write(phone.worker_id, translator)));
  const gone = results.filter((r) => r.gone).map((r) => r.phone.endpoint);
  if (gone.length === 0) return;
  const { error } = await db.from("push_subscriptions").delete().in("endpoint", gone);
  if (error) console.error("Could not tidy up after the messages", error);
}

/** Tells workers that their roster is published or has changed. */
export const sendRosterNews = (news: { worker_id: string; day: string; is_change: boolean }[], origin: string) =>
  tellWorkers(news.map((n) => n.worker_id), origin, (workerId, { t, day }) => {
    const mine = news.filter((n) => n.worker_id === workerId).sort((a, b) => a.day.localeCompare(b.day));
    return {
      title: t(mine.some((n) => n.is_change) ? "Your roster has changed" : "Your roster is ready"),
      body: t("{day}: open the app to see where you work.", { day: mine.length > 1 ? `${day(mine[0].day)} - ${day(mine.at(-1)!.day)}` : day(mine[0].day) }),
      tag: "roster",
    };
  });

/** Tells a worker that an admin added, changed or deleted one of their clockings. */
export const sendAttendanceNews = (workerId: string, date: string, origin: string) =>
  tellWorkers([workerId], origin, (_, { t, day }) => ({
    title: t("Your attendance was changed"),
    body: t("{day}: open the app to see what changed.", { day: day(date) }),
    tag: "attendance",
  }));

/** Reminds everyone who is due. `origin`, an https address, tells the phone companies who is sending. */
export async function sendClockReminders(origin: string): Promise<number> {
  const db = createServiceClient();
  const keys = await pushKeys();
  const { data: due, error } = await db.rpc("claim_clock_reminders");
  if (error) throw new Error(`Could not find who to remind: ${error.message}`);
  if (due.length === 0) return 0;

  const { sent, failed, gone, missed } = await deliver(due, (phone) =>
    sendTo(phone, { origin, keys, hours: 2 }, ({ t }) => ({ // later than this, the next reminder or the missed clock-out has taken its place
      title: t("You are still clocked in"),
      body: t("You clocked in at {time}. Clock out if you have finished work.", { time: formatTime(phone.clock_in_at) }),
    })),
  );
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
