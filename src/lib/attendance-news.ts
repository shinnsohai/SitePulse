import "server-only";
import { headers } from "next/headers";
import { after } from "next/server";
import { sendAttendanceNews } from "@/lib/push";

/** Tells the worker after the answer is sent. They also see it in the app, so a phone that cannot be reached is no failure. */
export async function tellWorker(workerId: string, day: string) {
  const origin = `https://${(await headers()).get("host")}`;
  after(() => sendAttendanceNews(workerId, day, origin).catch((e) => console.error("Could not send the attendance message", e)));
}
