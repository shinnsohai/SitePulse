import type { ClaimLine, ClaimMonth, ClaimSheet, SubLine } from "@/lib/database.types";
import { addDays } from "@/lib/dates";
import { inForce } from "@/lib/pay";

// What a client is charged for a day's work, by the lines of a claim sheet. The reports and the monthly claim both use this.
// The prices of a subcontractor work the same way, so they are read as the lines of a sheet too: see subLines.

export type LineValues = Pick<ClaimLine, "basis" | "price" | "day_hours" | "month_days" | "ot_price" | "sunday_times" | "holiday_times" | "night_times" | "night_from" | "night_to">;

export const BASES = { day: "Man-day", hour: "Hour", month: "Month, by days worked", fixed: "Fixed charge each month" } as const;
export const UNITS = { day: "Man-day", hour: "Hour", month: "Man-month", fixed: "Month" } as const;
export type Why = "" | "Sunday" | "Public holiday" | "Night";
/** One kind of hours: normal or overtime, with the reason when its price is not the usual one. */
export type Part = { kind: "normal" | "ot"; why: Why; times: number; /** In the unit of the line; overtime in hours. */ qty: number; hours: number; price: number; amount: number };

const isSunday = (day: string) => new Date(`${day}T00:00:00Z`).getUTCDay() === 0;
const covers = (l: Pick<ClaimLine, "from_date" | "to_date">, day: string) => l.from_date <= day && (l.to_date === null || l.to_date >= day);

/** The line for a role on a day: the worker's own, the role's, or else the one for other roles. The latest that has started counts. */
export function lineFor<T extends Pick<ClaimLine, "basis" | "role_id" | "from_date" | "to_date">>(lines: T[], roleId: string | null, day: string, workerId: string | null = null): T | undefined {
  const now = lines.filter((l) => l.basis !== "fixed" && covers(l, day));
  for (const id of [workerId, roleId]) {
    const own = id && inForce(now.filter((l) => l.role_id === id), day);
    if (own) return own;
  }
  return inForce(now.filter((l) => l.role_id === null), day);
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

/** What to claim for a worker's day. */
export const claimOfDay = (d: Day, facts: ClaimFacts): Place[] =>
  priceDay(d, facts, (r) => {
    const sheetId = r.package_id ? facts.sheetOf.get(r.package_id) : undefined;
    return { sheetId, line: sheetId ? lineFor(facts.lines.filter((l) => l.sheet_id === sheetId), (r.role && facts.roles.get(r.role)) || null, d.day) : undefined };
  });

export type SubFacts = Pick<ClaimFacts, "roles" | "holidays" | "workingDays"> & { /** From subLines. */ lines: ClaimLine[] };
/** What a subcontractor gets for a day of one of its workers. The places are those of claimOfDay, in the same order. */
export function subOfDay(d: Day, companyId: string, workerId: string, facts: SubFacts): Place[] {
  // Hours that an admin added on a day without work have no place.
  const day = d.records.length > 0 ? d : Number(d.other ?? 0) !== 0 ? { ...d, nt: 0, ot: 0, bonus: 0, records: [{ package_id: null, role: null, night: false, hours: 0 }] } : null;
  const mine = facts.lines.filter((l) => l.sheet_id === companyId);
  return day ? priceDay(day, facts, (r) => ({ sheetId: companyId, line: lineFor(mine, (r.role && facts.roles.get(r.role)) || null, d.day, workerId) })) : [];
}
/** A subcontractor's prices as the lines of a sheet of its own. A worker with their own price stands in the place of a role. */
export const subLines = (lines: SubLine[]): ClaimLine[] =>
  lines.map(({ company_id, worker_id, ...l }) => ({ ...l, sheet_id: company_id, role_id: worker_id ?? l.role_id, code: null, ot_code: null, ordered: null, ot_ordered: null, used_before: 0, ot_used_before: 0 }));

/** The first hours of the day are the normal ones, wherever they were worked. */
function priceDay(d: Day, facts: Pick<ClaimFacts, "holidays" | "workingDays">, find: (record: Day["records"][number]) => Pick<Place, "sheetId" | "line">): Place[] {
  const unsettled = d.nt === null;
  const paid = Number(d.nt ?? 0) + Number(d.ot ?? 0) + Number(d.bonus ?? 0);
  const other = Number(d.other ?? 0);
  const raw = d.records.reduce((sum, r) => sum + Number(r.hours ?? 0), 0);
  const places = new Map<string, Place & { spells: Spell[] }>();
  let done = 0;
  d.records.forEach((r, i) => {
    const key = `${r.package_id} ${r.role}`;
    const { sheetId, line } = find(r);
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

/** One worker's day on a claim. Without pay or cost, since this goes to the client. */
export type ClaimDay = { day: string; code: string; worker: string; role: string; package: string; qty: number; unit: string; ot: number; amount: number };
/** A sheet's month: what goes on the claim, and what keeps days off it. */
export type SheetClaim = { id: string; items: ClaimItem[]; days: ClaimDay[]; /** Days that are not settled in the timecards. */ unsettled: number; /** Roles at work without a price, with their days. */ unpriced: { role: string; days: number }[] };
type MonthInput = {
  /** The sheets, or the subcontractors. */
  ids: string[];
  lines: ClaimLine[];
  roles: { id: string; name: string }[];
  /** Codes by ID. */
  packages: ReadonlyMap<string, string>;
  workers: ClaimMonth[];
  month: string[];
  until: string;
  workingDays: number;
  placesOf: (worker: ClaimMonth, day: ClaimMonth["days"][number]) => Place[];
  /** The months before, for what is used of an order. */
  before: Tally[];
};
/** The month of every sheet, item by item and day by day. */
export function sheetClaims({ ids, lines, roles, packages, workers, month, until, workingDays: work, placesOf, before }: MonthInput): SheetClaim[] {
  const now = new Tally();
  now.addFixed(fixedCharges(lines, month, until));
  const claims = new Map(ids.map((id) => [id, { days: [] as ClaimDay[], unsettled: 0, unpriced: new Map<string, number>() }]));
  for (const w of workers) {
    for (const d of w.days) {
      if (d.day > until) continue;
      for (const p of placesOf(w, d)) {
        const claim = p.sheetId && claims.get(p.sheetId);
        const role = p.role ?? "No role";
        if (!claim) continue;
        if (p.unsettled) claim.unsettled += 1;
        else if (!p.line) claim.unpriced.set(role, (claim.unpriced.get(role) ?? 0) + 1);
        else {
          for (const part of p.parts) now.add(p.line, part);
          const sum = (kind: Part["kind"]) => p.parts.filter((x) => x.kind === kind).reduce((n, x) => n + x.qty, 0);
          claim.days.push({
            day: d.day, code: w.worker_code, worker: w.worker_name, role, package: p.packageId ? (packages.get(p.packageId) ?? "Unknown") : "", unit: UNITS[p.line.basis],
            qty: round(sum("normal"), 4), ot: round(sum("ot"), 2), amount: round(p.parts.reduce((n, x) => n + x.amount, 0), 2),
          });
        }
      }
    }
  }
  return ids.map((id) => {
    const c = claims.get(id)!;
    return {
      id, items: claimItems(id, lines, roles, now, before, month, work), unsettled: c.unsettled, unpriced: [...c.unpriced].map(([role, days]) => ({ role, days })),
      days: c.days.sort((a, b) => a.day.localeCompare(b.day) || a.worker.localeCompare(b.worker, "en", { numeric: true })),
    };
  });
}
/** The money of a claim, before GST. */
export const claimTotal = (items: ClaimItem[]) => round(items.reduce((sum, i) => sum + i.amount, 0), 2);

export const OTHER_ROLES = "Other roles";
export const lineName = (l: Pick<ClaimLine, "name" | "role_id">, roles: { id: string; name: string }[]) => l.name ?? roles.find((r) => r.id === l.role_id)?.name ?? OTHER_ROLES;
