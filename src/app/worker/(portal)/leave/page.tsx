import type { Metadata } from "next";
import { MyLeave } from "@/components/worker/my-leave";
import type { LeaveRequest } from "@/lib/database.types";
import { addDays, sgDate } from "@/lib/dates";
import { leaveBalance } from "@/lib/leave-balance";
import { loadLeaveBook } from "@/lib/leave-data";
import { createServiceClient } from "@/lib/supabase/service";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "Leave and MC" };

const REQUESTS_SHOWN = 30;
export type MyLeaveRequest = Pick<
  LeaveRequest,
  "id" | "kind" | "from_date" | "to_date" | "note" | "status" | "decision_note" | "unpaid_days" | "photo_deleted_at"
> & { hasPhoto: boolean };

export default async function WorkerLeavePage() {
  const worker = await requireWorker();
  // This client skips row level security, so the worker's own ID is what limits it to their requests.
  const db = createServiceClient();
  const [{ data, error }, book] = await Promise.all([
    db
      .from("leave_requests")
      .select("id, kind, from_date, to_date, note, status, decision_note, unpaid_days, photo_path, photo_deleted_at")
      .eq("worker_id", worker.id)
      .order("from_date", { ascending: false })
      .limit(REQUESTS_SHOWN),
    // Asking for leave must work even when the balance does not.
    loadLeaveBook(db, [worker.id]).catch((e) => void console.error("Could not load the leave balance", e)),
  ]);
  if (error) throw new Error(`Could not load your leave: ${error.message}`);
  const today = sgDate(new Date());
  const facts = book?.facts.get(worker.id);
  return (
    <MyLeave
      balance={book && facts ? leaveBalance(facts, book.taken.get(worker.id) ?? [], book.holidays, Number(today.slice(0, 4)), today) : null}
      requests={data.map(({ photo_path, ...r }) => ({ ...r, hasPhoto: photo_path !== null }))}
      earliest={addDays(today, -30)}
      latest={addDays(today, 365)}
    />
  );
}
