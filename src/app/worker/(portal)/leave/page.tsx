import type { Metadata } from "next";
import { MyLeave } from "@/components/worker/my-leave";
import type { LeaveRequest } from "@/lib/database.types";
import { addDays, sgDate } from "@/lib/dates";
import { createServiceClient } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Leave and MC" };

const REQUESTS_SHOWN = 30;
export type MyLeaveRequest = Pick<
  LeaveRequest,
  "id" | "kind" | "from_date" | "to_date" | "note" | "status" | "decision_note" | "photo_deleted_at"
> & { hasPhoto: boolean };

export default async function WorkerLeavePage() {
  const worker = await requireWorker();
  // This client skips row level security, so the worker's own ID is what limits it to their requests.
  const { data, error } = await createServiceClient()
    .from("leave_requests")
    .select("id, kind, from_date, to_date, note, status, decision_note, photo_path, photo_deleted_at")
    .eq("worker_id", worker.id)
    .order("from_date", { ascending: false })
    .limit(REQUESTS_SHOWN);
  if (error) throw new Error(`Could not load your leave: ${error.message}`);
  const today = sgDate(new Date());
  return (
    <MyLeave
      requests={data.map(({ photo_path, ...r }) => ({ ...r, hasPhoto: photo_path !== null }))}
      earliest={addDays(today, -30)}
      latest={addDays(today, 365)}
    />
  );
}
