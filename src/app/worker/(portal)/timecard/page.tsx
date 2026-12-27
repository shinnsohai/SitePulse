import type { Metadata } from "next";
import { MyTimecard } from "@/components/worker/my-timecard";
import { flagMissedClockOuts } from "@/lib/attendance";
import type { SearchParams } from "@/lib/attendance-report";
import { sgDate } from "@/lib/dates";
import { parseMonth } from "@/lib/month-grid";
import { loadSignature } from "@/lib/signatures";
import { createServiceClient } from "@/lib/supabase/service";
import { FIRST_MONTH, forWorker } from "@/lib/timecard";
import { loadChecked, loadTimecard } from "@/lib/timecards";
import { requireWorker } from "@/lib/worker-session";

export const metadata: Metadata = { title: "My timecard" };

export default async function MyTimecardPage({ searchParams }: { searchParams: Promise<SearchParams> }) {
  const worker = await requireWorker();
  await flagMissedClockOuts(worker.id);
  const thisMonth = sgDate(new Date()).slice(0, 7);
  const asked = parseMonth(await searchParams);
  const month = asked > thisMonth ? thisMonth : asked < FIRST_MONTH ? FIRST_MONTH : asked;
  // This client skips row level security, so the worker's own ID is what limits it to their timecard.
  const [card, checked, signature] = await Promise.all([
    loadTimecard(createServiceClient(), worker.id, month),
    loadChecked(createServiceClient(), worker.id, month),
    loadSignature({ worker_id: worker.id }),
  ]);
  if (!card) throw new Error("This worker has no timecard");
  return <MyTimecard key={month} card={forWorker(card)} checked={card.days.filter((d) => checked.get(d.day) === d.content).map((d) => d.day)} month={month} thisMonth={thisMonth} signature={signature?.url ?? null} hasSignature={signature !== null} />;
}
