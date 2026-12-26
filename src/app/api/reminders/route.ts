import { timingSafeEqual } from "node:crypto";
import { deleteOldLeavePhotos } from "@/lib/leave-photos";
import { sendClockReminders } from "@/lib/push";
import { createServiceClient } from "@/lib/supabase/service";

/** Called every 10 minutes by the database (supabase/schedule-reminders.sql). */
export async function POST(request: Request) {
  const given = Buffer.from(request.headers.get("authorization") ?? "");
  const db = createServiceClient();
  const { data, error } = await db.from("app_settings").select("job_token").single();
  if (error) {
    console.error("Could not check the scheduled job", error);
    return Response.json({ error: "Not available." }, { status: 503 });
  }
  const expected = Buffer.from(`Bearer ${data.job_token}`);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) {
    return Response.json({ error: "Not allowed." }, { status: 401 });
  }

  // One failing must not stop the other.
  const [reminders, photos] = await Promise.allSettled([sendClockReminders(`https://${new URL(request.url).host}`), deleteOldLeavePhotos()]);
  for (const result of [reminders, photos]) if (result.status === "rejected") console.error("The scheduled job failed", result.reason);
  const ok = reminders.status === "fulfilled" && photos.status === "fulfilled";
  if (ok) {
    const saved = await db.from("app_settings").update({ job_ran_at: new Date().toISOString() }).eq("only_row", true);
    if (saved.error) console.error("Could not record the run", saved.error);
  }
  return Response.json(
    {
      reminders: reminders.status === "fulfilled" ? reminders.value : "failed",
      photosDeleted: photos.status === "fulfilled" ? photos.value : "failed",
    },
    { status: ok ? 200 : 500 },
  );
}
