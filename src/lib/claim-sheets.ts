import type { ClaimLine, ClaimMonth, ClaimSheet } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { inForce } from "@/lib/pay";

// What a client is charged for a day's work, by the lines of a claim sheet. The cost report and the monthly claim both use this.

export type LineValues = Pick<ClaimLine, "basis" | "price" | "day_hours" | "month_days" | "ot_price" | "sunday_times" | "holiday_times" | "night_times" | "night_from" | "night_to">;

export const BASES = { day: "Man-day", hour: "Hour", month: "Month, by days worked", fixed: "Fixed charge each month" } as const;
export const UNITS = { day: "Man-day", hour: "Hour", month: "Man-month", fixed: "Month" } as const;
export type Why = "" | "Sunday" | "Public holiday" | "Night";
/** One kind of hours: normal or overtime, with the reason when its price is not the usual one. */
export type Part = { kind: "normal" | "ot"; why: Why; times: number; /** In the unit of the line; overtime in hours. */ qty: number; hours: number; price: number; amount: number };

const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
const covers = (l: Pick<ClaimLine, "from_date" | "to_date">, day: string) => l.from_date <= day && (l.to_date === null || l.to_date >= day);

/** The line for a role on a day: its own, or else the one for other roles. The latest that has started counts. */
export function lineFor<T extends Pick<ClaimLine, "basis" | "role_id" | "from_date" | "to_date">>(lines: T[], roleId: string | null, day: string): T | undefined {
  const now = lines.filter((l) => l.basis !== "fixed" && covers(l, day));
  return (roleId ? inForce(now.filter((l) => l.role_id === roleId), day) : undefined) ?? inForce(now.filter((l) => l.role_id === null), day);
}

/** Mondays to Saturdays that are no public holiday. */
export const workingDays = (month: string[], holidays: ReadonlySet<string>) => month.filter((d) => !isSunday(d) && !holidays.has(d)).length;

const HOUR = 3_600_000;
/** Hours between two moments that fall between two times of the day in Singapore, such as 22:00 to 07:00. */
export function hoursWithin(start: number, end: number, from: string, to: string): number {
  const at = (day: string, time: string) => Date.parse(`${day}T${time}:00+08:00`);
  let sum = 0;
  let day = addDays(new Date(start + 8 * HOUR).toISOString().slice(0, 10), -1);
  for (; at(day, "00:00") < end; day = addDays(day, 1)) sum += Math.max(0, Math.min(end, at(to <= from ? addDays(day, 1) : day, to)) - Math.max(start, at(day, from)));
  return sum / HOUR;
}

/** Dollars for a normal hour. */
export function hourPrice(l: LineValues, monthWorkingDays: number): number {
  if (l.basis === "hour") return Number(l.price);
  const day = l.basis === "month" ? Number(l.price) / (Number(l.month_days) || monthWorkingDays || 1) : Number(l.price);
  return day / Number(l.day_hours);
}

type Spell = { kind: Part["kind"]; night: boolean; hours: number };
/** Sunday, public holiday and night prices do not add up: the highest counts. Overtime is never charged below its own price. */
function priced(l: LineValues, spells: Spell[], sunday: boolean, holiday: boolean, monthWorkingDays: number): Part[] {
  const normal = hourPrice(l, monthWorkingDays);
  const ot = Number(l.ot_price ?? normal);
  const [dayTimes, dayWhy]: [number, Why] = holiday && l.holiday_times !== null ? [Number(l.holiday_times), "Public holiday"] : sunday && l.sunday_times !== null ? [Number(l.sunday_times), "Sunday"] : [1, ""];
  const perUnit = l.basis === "hour" ? 1 : Number(l.day_hours) * (l.basis === "month" ? Number(l.month_days) || monthWorkingDays || 1 : 1);
  const parts = new Map<string, Part>();
  for (const s of spells) {
    if (s.hours === 0) continue;
    const night = s.night && (dayWhy === "" || Number(l.night_times) > dayTimes);
    const [times, why]: [number, Why] = night ? [Number(l.night_times), "Night"] : [dayTimes, dayWhy];
    const each = s.kind === "normal" ? normal * times : why ? Math.max(ot, normal * times) : ot;
    const unit = s.kind === "normal" ? perUnit : 1;
    const key = `${s.kind} ${why}`;
    const p = parts.get(key) ?? { kind: s.kind, why, times, qty: 0, hours: 0, price: each * unit, amount: 0 };
    parts.set(key, { ...p, qty: p.qty + s.hours / unit, hours: p.hours + s.hours, amount: p.amount + s.hours * each });
  }
  return [...parts.values()];
}

export type ClaimFacts = {
  sheets: ClaimSheet[];
  lines: ClaimLine[];
  /** The sheet of each package. */
  sheetOf: ReadonlyMap<string, string>;
  /** The ID of each role, by name. */
  roles: ReadonlyMap<string, string>;
  holidays: ReadonlySet<string>;
  /** Working days of the month that is claimed. */
  workingDays: number;
};
type Day = Pick<ClaimMonth["days"][number], "day" | "nt" | "ot" | "bonus" | "other"> & { records: Omit<ClaimMonth["days"][number]["records"][number], "id">[] };
/** One place and role on a worker's day. `records` are their places in the day. */
export type Place = { packageId: string | null; role: string | null; records: number[]; share: number; sheetId: string | undefined; line: ClaimLine | undefined; parts: Part[]; unsettled: boolean };

/** What to claim for a worker's day. The first hours of the day are the normal ones, wherever they were worked. */
export function claimOfDay(d: Day, facts: ClaimFacts): Place[] {
  const unsettled = d.nt === null;
  const paid = Number(d.nt ?? 0) + Number(d.ot ?? 0) + Number(d.bonus ?? 0);
  const other = Number(d.other ?? 0);
  const raw = d.records.reduce((sum, r) => sum + Number(r.hours ?? 0), 0);
  const places = new Map<string, Place & { spells: Spell[] }>();
  let done = 0;
  d.records.forEach((r, i) => {
    const key = `${r.package_id} ${r.role}`;
    const sheetId = r.package_id ? facts.sheetOf.get(r.package_id) : undefined;
    const line = sheetId ? lineFor(facts.lines.filter((l) => l.sheet_id === sheetId), (r.role && facts.roles.get(r.role)) || null, d.day) : undefined;
    const place = places.get(key) ?? { packageId: r.package_id, role: r.role, records: [], share: 0, sheetId, line, parts: [], unsettled, spells: [] };
    places.set(key, place);
    const share = raw > 0 ? Number(r.hours ?? 0) / raw : 1 / d.records.length;
    const mine = paid * share;
    place.records.push(i);
    place.share += share;
    if (line && !unsettled) {
      const normal = Math.min(mine, Math.max(0, Number(line.day_hours) - done));
      // The meal break is not claimed. It is spread over the day, so that no one has to say when it was.
      const clock = mine > 0 ? Number(r.hours ?? 0) / mine : 0;
      const nightOf = (from: number, hours: number) => {
        if (!line.night_times || !line.night_from || !line.night_to || !r.from || hours <= 0) return 0;
        const start = Date.parse(r.from) + from * clock * HOUR;
        return Math.min(hours, hoursWithin(start, start + hours * clock * HOUR, line.night_from, line.night_to) / clock);
      };
      const nights = [nightOf(0, normal), nightOf(normal, mine - normal)];
      place.spells.push(
        { kind: "normal", night: false, hours: normal - nights[0] + other * share }, { kind: "normal", night: true, hours: nights[0] },
        { kind: "ot", night: false, hours: mine - normal - nights[1] }, { kind: "ot", night: true, hours: nights[1] },
      );
    }
    done += mine;
  });
  return [...places.values()].map(({ spells, ...p }) => ({ ...p, parts: p.line ? priced(p.line, spells, isSunday(d.day), facts.holidays.has(d.day), facts.workingDays) : [] }));
}

export type Charge = { line: ClaimLine; /** Part of the month. */ qty: number; amount: number; last: string };
/** Charges without a worker, for the days of the month up to a day. A month that is only partly covered counts in proportion. */
export function fixedCharges(lines: ClaimLine[], month: string[], until: string): Charge[] {
  const found = new Map<string, Charge>();
  for (const day of month) {
    if (day > until) break;
    for (const same of Map.groupBy(lines.filter((l) => l.basis === "fixed" && covers(l, day)), (l) => `${l.sheet_id} ${l.name!.toLowerCase()}`).values()) {
      const line = inForce(same, day)!;
      const c = found.get(line.id) ?? { line, qty: 0, amount: 0, last: day };
      found.set(line.id, { line, last: day, qty: c.qty + 1 / month.length, amount: c.amount + Number(line.price) / month.length });
    }
  }
  return [...found.values()];
}

// --------------------------------------------------------------- the monthly claim

const round = (n: number, places: number) => Math.round((n + Number.EPSILON) * 10 ** places) / 10 ** places;
/** Lines for the same thing on a sheet, such as the old and the new price of a role, share what was ordered. */
const thing = (l: ClaimLine) => `${l.sheet_id} ${l.basis} ${l.basis === "fixed" ? l.name!.toLowerCase() : l.role_id}`;

/** Quantities by line, and by what the line is for. */
export class Tally {
  parts = new Map<string, Part & { line: ClaimLine }>();
  add(line: ClaimLine, part: Part, workers = 1) {
    const key = `${line.id} ${part.kind} ${part.why} ${part.price}`;
    const p = this.parts.get(key) ?? { ...part, line, qty: 0, hours: 0, amount: 0 };
    this.parts.set(key, { ...p, qty: p.qty + part.qty * workers, hours: p.hours + part.hours * workers, amount: p.amount + part.amount * workers });
  }
  addFixed(charges: Charge[]) {
    for (const c of charges) this.add(c.line, { kind: "normal", why: "", times: 1, qty: c.qty, hours: 0, price: Number(c.line.price), amount: c.amount });
  }
  used(line: ClaimLine, kind: Part["kind"]): number {
    return [...this.parts.values()].filter((p) => thing(p.line) === thing(line) && p.kind === kind).reduce((sum, p) => sum + p.qty, 0);
  }
}

/** Every worker's day of a month, added up. Days without a line are left out. */
export function tallyOf(use: { workers: number; day: Day }[], facts: ClaimFacts, month: string[], until: string): Tally {
  const tally = new Tally();
  for (const u of use) {
    if (u.day.day > until) continue;
    for (const p of claimOfDay(u.day, facts)) if (p.line) for (const part of p.parts) tally.add(p.line, part, u.workers);
  }
  tally.addFixed(fixedCharges(facts.lines, month, until));
  return tally;
}

export type ClaimItem = { key: string; code: string; name: string; unit: string; qty: number; price: number; amount: number; ordered: number | null; /** With this month and what was claimed before Site Pulse. */ used: number | null };
/** The items of a sheet's claim for a month: every line that counts in it, normal hours first. */
export function claimItems(sheetId: string, lines: ClaimLine[], roles: { id: string; name: string }[], now: Tally, before: Tally[], month: string[], monthWorkingDays: number): ClaimItem[] {
  const mine = lines.filter((l) => l.sheet_id === sheetId && l.from_date <= month[month.length - 1] && (l.to_date === null || l.to_date >= month[0]));
  return mine.flatMap((line) => {
    const name = lineName(line, roles);
    const parts = [...now.parts.values()].filter((p) => p.line.id === line.id);
    // A price that a later one has replaced shows only if it was used this month.
    if (parts.length === 0 && mine.some((l) => l !== line && thing(l) === thing(line) && l.from_date > line.from_date && l.from_date <= month[0])) return [];
    const total = (kind: Part["kind"]) => round([now, ...before].reduce((sum, t) => sum + t.used(line, kind), Number(kind === "ot" ? line.ot_used_before : line.used_before)), 2);
    const item = (kind: Part["kind"], why: Why, part: { qty: number; price: number; times: number } | undefined, usual: number): ClaimItem => {
      const qty = round(part?.qty ?? 0, 4);
      const price = round(part?.price ?? usual, 4);
      const ordered = kind === "ot" ? line.ot_ordered : line.ordered;
      return {
        key: `${line.id} ${kind} ${why} ${price}`, code: (kind === "ot" ? line.ot_code : line.code) ?? "", name: [name, kind === "ot" && "overtime", why && `${why} (x ${round(part!.times, 2)})`].filter(Boolean).join(", "),
        unit: kind === "ot" ? "Hour" : UNITS[line.basis], qty, price, amount: round(qty * price, 2), ordered: why || ordered === null ? null : Number(ordered), used: why ? null : total(kind),
      };
    };
    const hour = line.basis === "fixed" ? 0 : hourPrice(line, monthWorkingDays);
    const kinds: Part["kind"][] = line.basis === "fixed" ? ["normal"] : ["normal", "ot"];
    return kinds.flatMap((kind) => {
      const usual = kind === "ot" ? Number(line.ot_price ?? hour) : Number(line.price);
      const of = parts.filter((p) => p.kind === kind);
      return [item(kind, "", of.find((p) => p.why === ""), usual), ...of.filter((p) => p.why !== "").map((p) => item(kind, p.why, p, usual))];
    });
  });
}

export const OTHER_ROLES = "Other roles";
export const lineName = (l: Pick<ClaimLine, "name" | "role_id">, roles: { id: string; name: string }[]) => l.name ?? roles.find((r) => r.id === l.role_id)?.name ?? OTHER_ROLES;
