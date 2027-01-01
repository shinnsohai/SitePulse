import { WebPushError } from "web-push";
import type { DueReminder } from "@/lib/database.types";

export type Send = (phone: DueReminder) => Promise<unknown>;

/** Sends to every phone. A phone that is gone no longer accepts messages. */
export async function sendEach<T>(phones: T[], send: (phone: T) => Promise<unknown>) {
  return Promise.all(
    phones.map(async (phone) => {
      try {
        await send(phone);
        return { phone, ok: true, gone: false };
      } catch (error) {
        const gone = error instanceof WebPushError && (error.statusCode === 404 || error.statusCode === 410);
        // Never the address of the phone, which is enough to send to it.
        if (!gone) console.error("A message was not delivered", error instanceof WebPushError ? error.statusCode : error);
        return { phone, ok: false, gone };
      }
    }),
  );
}

/**
 * Sends each reminder to every phone of its worker. `gone` are phones that no longer
 * accept messages. `failed` counts the other failures. `missed` are reminders that reached no phone, so they can be tried again.
 */
export async function deliver(due: DueReminder[], send: Send) {
  const results = await sendEach(due, send);
  const reached = new Set(results.filter((r) => r.ok).map((r) => r.phone.log_id));
  const missed = new Map(due.filter((d) => !reached.has(d.log_id)).map((d) => [d.log_id, d.hours]));
  return {
    sent: reached.size,
    failed: results.filter((r) => !r.ok && !r.gone).length,
    gone: results.filter((r) => r.gone).map((r) => r.phone.endpoint),
    missed: [...missed].map(([log_id, hours]) => ({ log_id, hours })),
  };
}
