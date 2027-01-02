// What the roster means for a worker. No reads or writes.
import type { RosterPlace, Shift } from "@/lib/database.types";
import { addDays, attendanceDate, sgDate, sgTimestamp } from "@/lib/dates";
import type { Language } from "@/lib/i18n/translator";
import type { ClockScope } from "@/lib/work-scope";

/** An admin's words in the worker's language, or in English where there is no translation. */
export type Words = { text: string; language: Language };
/** One place of a day, ready to read. */
export type RosterCardPlace = {
  shift: Shift;
  /** "08:00 - 17:00", when the shift has times. */
  times?: string | null;
  packageName: string;
  site: string | null;
  areaName: string | null;
  role: string | null;
  place: string | null;
  contact: string | null;
  precautions: Words | null;
  dayNote: Words | null;
  note: string | null;
};
/** One day, or several in a row that are the same. Without places, the worker was taken off. */
export type RosterCard = {
  /** `publishedAt` tells which version was on the screen. */
  days: { day: string; publishedAt: string }[];
  isChange: boolean;
  isRead: boolean;
  places: RosterCardPlace[];
};

type Slot = { shift: Shift; packageId: string; subPackageId: string | null };
export type RosterDays = { day: string; slots: Slot[] }[];
export type WorkerRoster = { cards: RosterCard[]; days: RosterDays };
/** What the worker should choose now, and the places by shift that are as rostered. */
export type RosterNow = { planned: { shift: Shift; packageId: string; subPackageId: string } | null; slots: Record<Shift, Slot[]> };

export const toSlot = (p: RosterPlace): Slot => ({ shift: p.shift, packageId: p.package_id, subPackageId: p.sub_package_id ?? null });

type Choice = { shift: Shift | null; packageId: string; subPackageId: string };
const fits = (slot: Slot, c: Choice) =>
  slot.shift === c.shift && slot.packageId === c.packageId && (slot.subPackageId === null || slot.subPackageId === c.subPackageId);

/** The place on the roster that a clock-in belongs to, "elsewhere", or null when there is no roster for that day. */
export function rosteredPlace(plan: RosterPlace[] | null, choice: Choice): RosterPlace | "elsewhere" | null {
  if (!plan?.length) return null;
  const found = plan.filter((p) => fits(toSlot(p), choice));
  return found.find((p) => p.sub_package_id) ?? found[0] ?? "elsewhere";
}

/** From this hour on, someone with a day and a night shift means the night one. */
const NIGHT_FROM_HOUR = 15;
export function rosterNow(days: RosterDays, at: Date): RosterNow {
  const of = (shift: Shift) => days.find((d) => d.day === attendanceDate(at, shift))?.slots ?? [];
  const slots = { Day: of("Day"), Night: of("Night") };
  const day = slots.Day.filter((s) => s.shift === "Day");
  const night = slots.Night.filter((s) => s.shift === "Night");
  const hour = Number(sgTimestamp(at.toISOString()).slice(11, 13));
  const meant = day.length > 0 && night.length > 0 ? (hour >= NIGHT_FROM_HOUR || attendanceDate(at, "Night") !== sgDate(at) ? night : day) : [...day, ...night];
  const [first] = meant;
  // With two places in one shift, only the worker knows which one it is now.
  const planned = first ? (meant.length === 1 ? { ...first, subPackageId: first.subPackageId ?? "" } : { shift: first.shift, packageId: "", subPackageId: "" }) : null;
  return { planned, slots };
}

export const isElsewhere = (now: RosterNow | undefined, c: Choice) =>
  now !== undefined && c.shift !== null && c.packageId !== "" && c.subPackageId !== "" && now.slots[c.shift].length > 0 && !now.slots[c.shift].some((s) => fits(s, c));

/** Marks what is on the roster as the worker's own. Forgets a planned place that cannot be chosen here. */
export function withRoster(scope: ClockScope, { days }: WorkerRoster, at: Date): ClockScope & { now: RosterNow } {
  const slots = days.flatMap((d) => d.slots);
  const now = rosterNow(days, at);
  const { planned } = now;
  const canChoose = !planned?.packageId || scope.packages.some((p) => p.id === planned.packageId);
  const hasArea = !planned?.subPackageId || scope.subPackages.some((s) => s.id === planned.subPackageId);
  return {
    packages: scope.packages.map((p) => ({ ...p, assigned: p.assigned || slots.some((s) => s.packageId === p.id) })),
    subPackages: scope.subPackages.map((p) => ({ ...p, assigned: p.assigned || slots.some((s) => s.subPackageId === p.id) })),
    now: { ...now, planned: canChoose && planned ? { ...planned, subPackageId: hasArea ? planned.subPackageId : "" } : null },
  };
}

/** Puts days in a row together when everything on them is the same. `same` tells by text. */
export function joinDays<T extends { day: string; same: string }>(days: T[]): T[][] {
  const groups: T[][] = [];
  for (const d of days) {
    const group = groups.at(-1);
    const last = group?.at(-1);
    if (group && last && last.same === d.same && addDays(last.day, 1) === d.day) group.push(d);
    else groups.push([d]);
  }
  return groups;
}

/** What is still to read, and the work of today and tomorrow. */
export const cardsToShow = (cards: RosterCard[], today: string) =>
  cards.filter((c) => c.days.at(-1)!.day >= today && (!c.isRead || (c.places.length > 0 && c.days[0].day <= addDays(today, 1))));

/** The Monday of this week. */
export function mondayOf(day: string): string {
  return addDays(day, -((new Date(`${day}T00:00:00Z`).getUTCDay() + 6) % 7));
}

/** The number in "Mr Lim 9123 4567", to call it. */
export const phoneIn = (contact: string) => contact.match(/\+?\d[\d -]{6,}\d/)?.[0].replace(/[ -]/g, "") ?? null;
