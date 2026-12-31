import "server-only";
import { unstable_cache } from "next/cache";
import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database, LateClockIn, PublicHoliday, Timecard, TimecardEarlyClosing, TimecardState, WorkerDay } from "@/lib/database.types";
import { addDays, sgDate } from "@/lib/dates";
import { fetchAll } from "@/lib/fetch-all";
import { monthDays } from "@/lib/month-grid";
import { signPhotos } from "@/lib/photos";
import { loadCompanies } from "@/lib/reference-data";
import { createServiceClient, LOGO_BUCKET, SIGNATURE_BUCKET } from "@/lib/supabase/service";
import { FIRST_MONTH, type SheetCard } from "@/lib/timecard";

type Db = SupabaseClient<Database>;
/** Without the days, for a list of everyone. */
export type TimecardSummary = Omit<Timecard, "days">;
/** With the finished days that no admin has reviewed yet. */
export type ListedTimecard = TimecardSummary & { to_review: number };

const SUMMARY = [
  "id", "worker_code", "worker_name", "trade", "fin", "wp_company", "payout_company", "nt", "ot", "bonus", "other", "days_recorded",
  "unsigned", "blocked", "late", "state", "content", "worker_signature_id", "worker_signed_at", "approval_id", "admin_name", "admin_signature_id", "approved_at",
  "early_last_day", "early_kind", "early_note", "early_by",
] as const satisfies (keyof TimecardSummary)[];

const numbers = <T extends TimecardSummary>(c: T): T => ({ ...c, nt: Number(c.nt), ot: Number(c.ot), bonus: Number(c.bonus), other: Number(c.other) });

const byWorker = (a: { worker_name: string; worker_code: string }, b: { worker_name: string; worker_code: string }) =>
  a.worker_name.localeCompare(b.worker_name, "en", { numeric: true }) || a.worker_code.localeCompare(b.worker_code);

/** Every worker's month, by name. */
export async function loadTimecards(db: Db, month: string): Promise<ListedTimecard[]> {
  const [cards, counts] = await Promise.all([
    fetchAll<Timecard>((afterId, limit) => {
      const query = db.rpc("timecards", { p_month: `${month}-01` }).select(SUMMARY.join(",") as "*");
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
    fetchAll<{ id: string; to_review: number }>((afterId, limit) => {
      const query = db.rpc("timecard_review_counts", { p_month: `${month}-01` });
      return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
    }),
  ]);
  const toReview = new Map(counts.map((c) => [c.id, c.to_review]));
  return cards.map((c) => ({ ...numbers(c), to_review: c.state === "approved" ? 0 : (toReview.get(c.id) ?? 0) })).sort(byWorker);
}

/** One day of everyone who has something on it, by name. */
export async function loadDay(db: Db, day: string): Promise<WorkerDay[]> {
  const rows = await fetchAll<WorkerDay>((afterId, limit) => {
    const query = db.rpc("timecards_of_day", { p_day: day });
    return (afterId ? query.gt("id", afterId) : query).order("id").limit(limit);
  });
  return rows.sort(byWorker);
}

/** One worker's month with its days. Check first that the caller may see this worker. */
export async function loadTimecard(db: Db, workerId: string, month: string): Promise<Timecard | null> {
  const { data, error } = await db.rpc("timecards", { p_month: `${month}-01`, p_worker: workerId });
  if (error) throw new Error(`Could not load the timecard: ${error.message}`);
  return data[0] ? numbers(data[0]) : null;
}

/** The days that an admin reviewed, each with the content they saw. Never who: this is for the worker. */
export async function loadChecked(db: Db, workerId: string, month: string): Promise<Map<string, string>> {
  const days = monthDays(month);
  const { data, error } = await db.from("timecard_last_reviews").select("day, content").eq("worker_id", workerId).gte("day", days[0]).lte("day", days[days.length - 1]);
  if (error) throw new Error(`Could not load the reviewed days: ${error.message}`);
  return new Map(data.map((r) => [r.day, r.content]));
}

export async function loadHolidays(db: Db, from: string, to: string): Promise<PublicHoliday[]> {
  const { data, error } = await db.from("public_holidays").select("day, name").gte("day", from).lte("day", to).order("day");
  if (error) throw new Error(`Could not load the public holidays: ${error.message}`);
  return data;
}

/**
 * Everything needed to draw the sheets, in the order asked for. The links open signatures,
 * so check first that the caller may see these workers.
 */
export async function loadSheets(db: Db, month: string, workerIds: string[]): Promise<SheetCard[]> {
  const days = monthDays(month);
  const waiting = workerIds.map((id, i) => [id, i] as const);
  const found: (Timecard | null)[] = [];
  const next = async () => {
    for (let item = waiting.shift(); item; item = waiting.shift()) found[item[1]] = await loadTimecard(db, item[0], month);
  };
  const [holidays, companies] = await Promise.all([
    loadHolidays(db, days[0], days[days.length - 1]),
    loadCompanies(),
    ...Array.from({ length: 8 }, next),
  ]);
  const cards = found.filter((c) => c !== null);

  const service = createServiceClient();
  const used = cards.flatMap((c) => [c.worker_signature_id, c.admin_signature_id, ...c.days.map((d) => (d.state === "signed" ? d.signature_id : null))]);
  const ids = [...new Set(used.filter((id) => id !== null))];
  const files = new Map<string, string>();
  for (let i = 0; i < ids.length; i += 200) {
    const { data, error } = await service.from("signatures").select("id, file").in("id", ids.slice(i, i + 200));
    if (error) throw new Error(`Could not load the e-signs: ${error.message}`);
    for (const s of data) files.set(s.id, s.file);
  }
  const logoOf = (c: Timecard) => companies.find((company) => company.name === c.payout_company)?.logo ?? null;
  const [links, logos] = await Promise.all([
    signPhotos(service, SIGNATURE_BUCKET, [...files.values()]),
    signPhotos(service, LOGO_BUCKET, cards.map(logoOf)),
  ]);
  const missing = ids.filter((id) => !links[files.get(id) ?? ""]);
  if (missing.length > 0) throw new Error(`No link for ${missing.length} e-signs`);
  return cards.map((c) => ({
    ...c,
    month,
    holidays: holidays.map((h) => h.day),
    logo: logos[logoOf(c) ?? ""] ?? null,
    signatures: Object.fromEntries(
      [c.worker_signature_id, c.admin_signature_id, ...c.days.map((d) => d.signature_id)].flatMap((id) => (id && files.has(id) ? [[id, links[files.get(id)!]]] : [])),
    ),
  }));
}

export type ToSign = { days: number; month: string; lastMonth: boolean };
/** Cleared when the worker signs. */
export const toSignTag = (workerId: string) => `to-sign:${workerId}`;

/**
 * What this worker still has to sign, this month and last month. Kept for 10 minutes: it is only a
 * reminder, and working out two timecards at every opening of Clock was most of the database's work.
 */
export const loadToSign = (workerId: string): Promise<ToSign | null> =>
  unstable_cache(findToSign, ["to-sign", "1"], { tags: [toSignTag(workerId)], revalidate: 600 })(workerId, sgDate(new Date()));

async function findToSign(workerId: string, today: string): Promise<ToSign | null> {
  const thisMonth = today.slice(0, 7);
  const lastMonth = addDays(`${thisMonth}-01`, -1).slice(0, 7);
  const months = [lastMonth, thisMonth].filter((m) => m >= FIRST_MONTH);
  const cards = await Promise.all(months.map((m) => loadTimecard(createServiceClient(), workerId, m)));
  // The older month first: it is waiting to be paid.
  for (const [i, card] of cards.entries()) {
    if (card && (card.unsigned > 0 || card.state === "worker")) return { days: card.unsigned, month: months[i], lastMonth: months[i] === lastMonth };
  }
  return null;
}

export type EarlyClosing = TimecardEarlyClosing & { worker_code: string; worker_name: string; state: TimecardState };
const REVIEWED = 20;
/** Months closed early that nobody has approved, with what each waits for. */
export async function loadEarlyClosings(db: Db): Promise<{ closings: EarlyClosing[]; total: number }> {
  const { data, count, error } = await db.from("early_closings_to_review").select("*", { count: "exact" }).order("last_day").order("id").limit(REVIEWED);
  if (error) throw new Error(`Could not load the months closed early: ${error.message}`);
  const cards = await Promise.all(data.map((c) => loadTimecard(db, c.worker_id, c.month.slice(0, 7))));
  return { closings: data.map((c, i) => ({ ...c, state: cards[i]?.state ?? "empty" })), total: count ?? data.length };
}

const SHOWN = 50;
/** Late clock-ins that no admin has decided, oldest first. */
export async function loadLateClockIns(db: Db): Promise<{ late: LateClockIn[]; total: number }> {
  const { data, count, error } = await db
    .from("late_clock_ins")
    .select("id, worker_id, worker_code, worker_name, attendance_date, shift, package_code, clock_in_at, starts_at, late_minutes", { count: "exact" })
    .order("clock_in_at")
    .limit(SHOWN);
  if (error) throw new Error(`Could not load late clock-ins: ${error.message}`);
  return { late: data, total: count ?? data.length };
}
