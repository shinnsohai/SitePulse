import "server-only";
import type { createServiceClient } from "@/lib/supabase/service";
import { checkLeave, type LeaveCheck, type TakenLeave } from "@/lib/leave-balance";
import type { LeaveFacts } from "@/lib/database.types";
import { fetchAll } from "@/lib/fetch-all";

// For an admin's own client, which sees their workers only, or the server's, which must be given the workers.
type Db = ReturnType<typeof createServiceClient>;

export type LeaveBook = { facts: Map<string, LeaveFacts>; taken: Map<string, TakenLeave[]>; holidays: Set<string> };
/** What the balances of these workers are worked out from. All workers of the admin when none are given. */
export async function loadLeaveBook(db: Db, workerIds?: string[]): Promise<LeaveBook> {
  const [facts, taken, holidays] = await Promise.all([
    db.rpc("leave_facts", workerIds ? { p_workers: workerIds } : {}),
    fetchAll<TakenLeave & { id: string; worker_id: string }>((afterId, limit) => {
      let query = db.from("leave_requests").select("id, worker_id, kind, from_date, to_date, unpaid_days, status").eq("status", "Approved");
      if (workerIds) query = query.in("worker_id", workerIds);
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    db.from("public_holidays").select("day"),
  ]);
  const error = facts.error ?? holidays.error;
  if (error) throw new Error(`Could not load the leave balances: ${error.message}`);
  return { facts: new Map(facts.data!.map((f) => [f.worker_id, f])), taken: Map.groupBy(taken, (t) => t.worker_id), holidays: new Set(holidays.data!.map((h) => h.day)) };
}

/** What approving this request would do to the balance. Null while the worker's start date is not known. */
export async function checkLeaveRequest(db: Db, leaveId: string): Promise<LeaveCheck | null> {
  const { data: l, error } = await db.from("leave_requests").select("worker_id, kind, from_date, to_date").eq("id", leaveId).maybeSingle();
  if (error) throw new Error(`Could not load the leave: ${error.message}`);
  if (!l) return null;
  const book = await loadLeaveBook(db, [l.worker_id]);
  const facts = book.facts.get(l.worker_id);
  return facts ? checkLeave(l, facts, book.taken.get(l.worker_id) ?? [], book.holidays) : null;
}
