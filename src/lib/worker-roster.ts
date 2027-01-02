import "server-only";
import type { RosterPlace, Shift } from "@/lib/database.types";
import { addDays, attendanceDate, sgDate } from "@/lib/dates";
import type { Language } from "@/lib/i18n/translator";
import { loadList, loadPackages } from "@/lib/reference-data";
import { joinDays, type RosterCard, type RosterCardPlace, toSlot, type WorkerRoster, type Words } from "@/lib/roster";
import { createServiceClient } from "@/lib/supabase/service";

const DAYS_AHEAD = 31;

type Translated = Partial<Record<string, string>> | undefined;
function words(own: Translated, field: "precautions" | "note", language: Language): Words | null {
  const translated = language === "en" ? undefined : own?.[`${field}_${language}`];
  if (translated) return { text: translated, language };
  const english = own?.[field];
  return english ? { text: english, language: "en" } : null;
}

/** What was published for this worker, from yesterday on, since a night shift goes past midnight. */
export async function loadWorkerRoster(workerId: string, language: Language): Promise<WorkerRoster> {
  const today = sgDate(new Date());
  const [{ data, error }, { packages, subPackages }, trades] = await Promise.all([
    createServiceClient()
      .from("roster_days").select("day, plan, is_change, published_at, read_at")
      .eq("worker_id", workerId).gte("day", addDays(today, -1)).lte("day", addDays(today, DAYS_AHEAD)).order("day"),
    loadPackages(),
    loadList("trades"),
  ]);
  if (error) throw new Error(`Could not load the roster: ${error.message}`);
  const ready = (p: RosterPlace): RosterCardPlace => {
    const pkg = packages.find((x) => x.id === p.package_id);
    return {
      shift: p.shift,
      times: p.starts && p.ends ? `${p.starts} - ${p.ends}` : null,
      packageName: pkg?.name ?? "",
      site: pkg?.site ?? null,
      areaName: subPackages.find((s) => s.id === p.sub_package_id)?.name ?? null,
      role: trades.find((t) => t.id === p.role_id)?.name ?? null,
      place: p.briefing?.place ?? null,
      contact: p.contact ?? p.briefing?.contact ?? null,
      precautions: words(p.briefing, "precautions", language),
      dayNote: words(p.day_note, "note", language),
      note: p.note ?? null,
    };
  };
  const cards: RosterCard[] = joinDays(
    data.filter((d) => d.day >= today).map((d) => ({ ...d, same: JSON.stringify([d.plan, d.is_change, d.read_at !== null]) })),
  ).map((group) => ({
    days: group.map((d) => ({ day: d.day, publishedAt: d.published_at })),
    isChange: group[0].is_change,
    isRead: group[0].read_at !== null,
    places: group[0].plan.map(ready),
  }));
  return { cards, days: data.map((d) => ({ day: d.day, slots: d.plan.map(toSlot) })) };
}

/** For pages that must open without it: nothing about the roster may stop anyone from clocking in. */
export const loadWorkerRosterSafely = (workerId: string, language: Language) =>
  loadWorkerRoster(workerId, language).catch((e): WorkerRoster => {
    console.error("Could not load the roster", e);
    return { cards: [], days: [] };
  });

/** What was published for the day that a clock-in at this time counts for. */
export async function loadPlan(workerId: string, at: Date, shift: Shift): Promise<RosterPlace[] | null> {
  const { data, error } = await createServiceClient().from("roster_days").select("plan").eq("worker_id", workerId).eq("day", attendanceDate(at, shift)).maybeSingle();
  if (error) console.error("Could not compare a clock-in with the roster", error);
  return data?.plan ?? null;
}

/** Marks these days as read. False when one has changed since it was on the screen. */
export async function markRead(workerId: string, days: { day: string; publishedAt: string }[], kiosk?: string): Promise<boolean> {
  const db = createServiceClient();
  const answers = await Promise.all(days.map((d) => db.rpc("read_roster", { p_worker: workerId, p_day: d.day, p_published_at: d.publishedAt, ...(kiosk && { p_kiosk: kiosk }) })));
  const error = answers.find((a) => a.error)?.error;
  if (error) throw new Error(`Could not save who read the roster: ${error.message}`);
  return answers.every((a) => a.data === true);
}
