// The roster of many days: short codes, the Excel file, swaps, and the working hours that the law limits. No reads or writes.
import type { GridDay, GridPlace, Package, RosterPattern, Shift, ShiftTime, SubPackage } from "@/lib/database.types";
import { addDays, formatDay, isDate, monthName } from "@/lib/dates";

export type PlanLists = {
  shifts: ShiftTime[];
  packages: Pick<Package, "id" | "code" | "name" | "is_active">[];
  subPackages: Pick<SubPackage, "id" | "code" | "name" | "package_id" | "is_active">[];
};
export type WorkerDays = Record<string, GridDay>;
/** A day to save. Without places and off, the worker is taken off the roster. */
export type DayToSave = { worker: string; day: string; off?: "Off" | "Rest"; follow?: boolean; places?: GridPlace[] };

const OFF_CODES = { Off: "OFF", Rest: "REST" } as const;
/** In a file, an empty cell changes nothing, and this takes the worker off. */
export const CLEAR = "-";
const tidy = (s: string) => s.toUpperCase().replace(/\s+/g, " ").replace(/ ?\/ ?/g, "/").trim();

// ------------------------------------------------------------------- codes

/** "D1 / PKG-A / L2" */
export function placeCode(p: GridPlace, { shifts, packages, subPackages }: PlanLists): string {
  return [
    shifts.find((s) => s.id === p.shift_id)?.code ?? p.shift.toUpperCase(),
    packages.find((x) => x.id === p.package_id)?.code ?? "?",
    ...(p.sub_package_id ? [subPackages.find((x) => x.id === p.sub_package_id)?.code ?? "?"] : []),
  ].join(" / ");
}
export const dayCode = (d: GridDay | undefined, lists: PlanLists): string =>
  d?.places ? d.places.map((p) => placeCode(p, lists)).join("; ") : d?.off ? OFF_CODES[d.off] : "";

export type CodeReader = (text: string) => { places: GridPlace[] } | { off: "Off" | "Rest" } | { clear: true } | { error: string };
/** Reads the codes of a cell. Codes can hold a slash, so the package and area are looked up as a whole. */
export function codeReader(lists: PlanLists): CodeReader {
  const places = new Map<string, Pick<GridPlace, "package_id" | "sub_package_id">>();
  const packages = lists.packages.filter((p) => p.is_active);
  for (const s of lists.subPackages) {
    const pkg = s.is_active && packages.find((p) => p.id === s.package_id);
    if (pkg) places.set(tidy(`${pkg.code}/${s.code}`), { package_id: pkg.id, sub_package_id: s.id });
  }
  for (const p of packages) places.set(tidy(p.code), { package_id: p.id });
  const shifts = new Map<string, Pick<GridPlace, "shift" | "shift_id">>([["DAY", { shift: "Day" }], ["NIGHT", { shift: "Night" }]]);
  for (const s of lists.shifts) if (s.is_active) shifts.set(s.code, { shift: s.kind, shift_id: s.id });

  return (text) => {
    const words = tidy(text);
    if (words === CLEAR) return { clear: true };
    if (words === OFF_CODES.Off) return { off: "Off" };
    if (words === OFF_CODES.Rest) return { off: "Rest" };
    const found: GridPlace[] = [];
    for (const part of words.split(";").map((x) => x.trim()).filter(Boolean)) {
      const at = part.indexOf("/");
      if (at < 0) return { error: `"${part}" needs a shift and a package, such as D1 / PKG-A` };
      const [shift, place] = [shifts.get(part.slice(0, at)), places.get(part.slice(at + 1))];
      if (!shift) return { error: `no shift with the code ${part.slice(0, at)}` };
      if (!place) return { error: `no package or area with the code ${part.slice(at + 1)}` };
      const next = { ...shift, ...place };
      if (found.some((f) => samePlace(f, next))) return { error: "the same place twice" };
      found.push(next);
    }
    if (found.length === 0) return { error: "nothing to read" };
    return found.length > 4 ? { error: "more than 4 places" } : { places: found };
  };
}

const samePlace = (a: GridPlace, b: GridPlace) =>
  a.shift === b.shift && a.package_id === b.package_id && (a.sub_package_id ?? null) === (b.sub_package_id ?? null);
const fullSame = (a: GridPlace, b: GridPlace) => samePlace(a, b) && (a.shift_id ?? null) === (b.shift_id ?? null);

// ------------------------------------------------------------------- Excel

export type PlanWorker = { id: string; worker_code: string; full_name: string; trade: string | null };
const HEAD = ["Worker ID", "Worker", "Trade"];

/** One row for each worker and one column for each day. */
export function planTable(workers: PlanWorker[], grid: Record<string, WorkerDays>, days: string[], lists: PlanLists): string[][] {
  return [[...HEAD, ...days], ...workers.map((w) => [w.worker_code, w.full_name, w.trade ?? "", ...days.map((d) => dayCode(grid[w.id]?.[d], lists))])];
}

/** The second sheet, which says what may be written in a cell. */
export const codeTable = ({ shifts, packages, subPackages }: PlanLists): string[][] => [
  ["Write this", "It means"],
  ["D1 / PKG-A", "A shift and a package, with a slash between them. The area may follow after another slash."],
  ["D1 / PKG-A; N1 / PKG-B", "Two places on one day, with a semicolon between them"],
  ["OFF", "A day off"],
  ["REST", "The rest day of the week"],
  [CLEAR, "Takes the worker off the roster on this day"],
  ["(empty)", "Changes nothing"],
  ...shifts.filter((s) => s.is_active).map((s) => [s.code, `Shift: ${s.name}, ${shiftTimes(s)}`]),
  ["DAY", "Shift: any day shift"],
  ["NIGHT", "Shift: any night shift"],
  ...packages.filter((p) => p.is_active).flatMap((p) => [
    [p.code, `Package: ${p.name}`],
    ...subPackages.filter((s) => s.is_active && s.package_id === p.id).map((s) => [`${p.code} / ${s.code}`, `Area: ${p.name}, ${s.name}`]),
  ]),
];

type Cell = string | number | boolean | Date | null | undefined;
export type PlanFile = { from: string; to: string; cells: { worker: PlanWorker; day: string; text: string }[]; errors: string[] };

function dayOf(cell: Cell): string | null {
  if (cell instanceof Date) return cell.toISOString().slice(0, 10);
  const text = String(cell ?? "").trim();
  if (isDate(text)) return text;
  const [, d, m, y] = text.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) ?? [];
  const day = y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : "";
  return isDate(day) ? day : null;
}

/** What a file says, before comparing it with the roster. Days that are over are left out. */
export function readPlan(rows: Cell[][], workers: PlanWorker[], today: string, last: string): PlanFile {
  const none = (error: string): PlanFile => ({ from: today, to: today, cells: [], errors: [error] });
  const [head = [], ...body] = rows;
  const idAt = head.findIndex((h) => tidy(String(h ?? "")) === "WORKER ID");
  if (idAt < 0) return none('The first row needs a column "Worker ID".');
  const columns = head.map((h, at) => ({ at, day: dayOf(h) })).filter((c): c is { at: number; day: string } => c.day !== null);
  if (columns.length === 0) return none("The first row needs days, such as 2027-01-04.");
  const twice = columns.find((c, i) => columns.findIndex((x) => x.day === c.day) < i);
  if (twice) return none(`The day ${twice.day} is there twice.`);
  const errors: string[] = [];
  const late = columns.filter((c) => c.day > last);
  if (late.length > 0) errors.push(`${late[0].day}: the roster goes up to 3 months ahead.`);
  const open = columns.filter((c) => c.day >= today && c.day <= last);
  if (open.length === 0 && late.length === 0) return none("Every day in this file is over.");
  const byCode = new Map(workers.map((w) => [w.worker_code.toUpperCase(), w]));
  const seen = new Set<string>();
  const cells: PlanFile["cells"] = [];
  body.forEach((row, i) => {
    const code = String(row[idAt] ?? "").trim().toUpperCase();
    const filled = open.flatMap(({ at, day }) => {
      const text = String(row[at] ?? "").trim();
      return text ? [{ day, text }] : [];
    });
    if (!code) {
      if (filled.length > 0) errors.push(`Row ${i + 2}: no Worker ID.`);
      return;
    }
    const worker = byCode.get(code);
    if (!worker) {
      errors.push(`Row ${i + 2}: no active worker ${code} in your list.`);
      return;
    }
    if (seen.has(code)) {
      errors.push(`Row ${i + 2}: ${code} is there twice.`);
      return;
    }
    seen.add(code);
    cells.push(...filled.map((f) => ({ worker, ...f })));
  });
  const days = open.map((c) => c.day).sort();
  return { from: days[0] ?? today, to: days.at(-1) ?? today, cells, errors };
}

export type PlanChange = { worker: PlanWorker; day: string; from: string; to: string; save: DayToSave };
/** Only the days of the file that differ from the roster. */
export function comparePlan(file: PlanFile, grid: Record<string, WorkerDays>, lists: PlanLists): { changes: PlanChange[]; errors: string[] } {
  const readCode = codeReader(lists);
  const errors: string[] = [];
  const changes: PlanChange[] = [];
  for (const { worker, day, text } of file.cells) {
    const now = grid[worker.id]?.[day];
    const before = dayCode(now, lists);
    // Also a cell with a shift or package that was switched off since.
    if (tidy(text) === tidy(before)) continue;
    const wanted = readCode(text);
    if ("error" in wanted) {
      errors.push(`${worker.worker_code}, ${day}: ${wanted.error}.`);
      continue;
    }
    const same = "clear" in wanted ? !now
      : "off" in wanted ? now?.off === wanted.off
      : now?.places?.length === wanted.places.length && wanted.places.every((p) => now.places!.some((x) => fullSame(x, p)));
    if (same) continue;
    const save: DayToSave = { worker: worker.id, day };
    if ("off" in wanted) save.off = wanted.off;
    if ("places" in wanted) {
      // The role, contact person and note stay with the package.
      save.places = wanted.places.map((p) => {
        const old = now?.places?.find((x) => x.package_id === p.package_id);
        return { ...p, ...(old?.role_id && { role_id: old.role_id }), ...(old?.contact && { contact: old.contact }), ...(old?.note && { note: old.note }) };
      });
    }
    changes.push({ worker, day, from: before, to: dayCode(asDay(save), lists), save });
  }
  return { changes, errors };
}

const asDay = (s: DayToSave): GridDay | undefined => (s.places?.length ? { places: s.places } : s.off ? { off: s.off } : undefined);

/** The roster as it would be after saving. */
export function withChanges(grid: Record<string, WorkerDays>, changes: DayToSave[]): Record<string, WorkerDays> {
  const next = { ...grid };
  for (const c of changes) {
    const days = { ...next[c.worker] };
    const day = asDay(c);
    if (day) days[c.day] = day;
    else delete days[c.day];
    next[c.worker] = days;
  }
  return next;
}

// ------------------------------------------------------------- swaps and moves

const moved = (worker: string, day: string, what: GridDay | undefined): DayToSave => ({ worker, day, ...(what?.places ? { places: what.places } : what?.off ? { off: what.off } : {}) });
/** Each does the work of the other. Someone who works in their own trade goes on doing that. */
export function swapWorkers(a: PlanWorker, b: PlanWorker, days: string[], grid: Record<string, WorkerDays>, trades: { id: string; name: string }[]): DayToSave[] {
  const own = (w: PlanWorker) => trades.find((t) => t.name === w.trade)?.id;
  const give = (from: PlanWorker, to: PlanWorker, day: string) => {
    const what = grid[from.id]?.[day];
    const places = what?.places?.map(({ role_id, ...p }) => ({ ...p, ...(role_id && role_id !== own(from) && { role_id }) }));
    return moved(to.id, day, places ? { places } : what);
  };
  return days.filter((d) => dayKey(grid[a.id]?.[d]) !== dayKey(grid[b.id]?.[d])).flatMap((d) => [give(a, b, d), give(b, a, d)]);
}
const dayKey = (d: GridDay | undefined) => JSON.stringify([d?.off, d?.places]);
/** The two days of one worker change places. */
export const moveDay = (worker: string, from: string, to: string, grid: Record<string, WorkerDays>): DayToSave[] =>
  [moved(worker, to, grid[worker]?.[from]), moved(worker, from, grid[worker]?.[to])];

// ------------------------------------------------------------------- hours

const minutes = (time: string) => Number(time.slice(0, 2)) * 60 + Number(time.slice(3, 5));
/** Without the break. */
export const shiftHours = (s: Pick<ShiftTime, "starts" | "ends" | "break_minutes">) => (((minutes(s.ends) - minutes(s.starts) + 1440) % 1440 || 1440) - s.break_minutes) / 60;
export const shiftTimes = (s: Pick<ShiftTime, "starts" | "ends">) => `${s.starts.slice(0, 5)} to ${s.ends.slice(0, 5)}`;

/** The limits of the Employment Act, as MOM publishes them. */
export const LIMITS = { dayHours: 12, weekHours: 44, monthOvertime: 72, daysBetweenRest: 12 } as const;
/** When a place has no shift with times. */
const USUAL_HOURS = 8;
const round = (n: number) => Math.round(n * 10) / 10;

export type PlanWarning = { kind: "day" | "rest" | "week" | "overtime"; text: string };
/**
 * Warns about what is planned for one worker. `from` to `to` are the days on the screen; the days around them count
 * towards weeks and months, as far as they are given. Nothing is stopped, since only HR knows about exemptions.
 */
export function planWarnings(days: WorkerDays, shifts: ShiftTime[], from: string, to: string): PlanWarning[] {
  const hours = (day: string) =>
    (days[day]?.places ?? []).reduce((sum, p) => {
      const shift = shifts.find((s) => s.id === p.shift_id);
      return sum + (shift ? shiftHours(shift) : USUAL_HOURS);
    }, 0);
  const warnings: PlanWarning[] = [];
  const range = (a: string, b: string) => {
    const list: string[] = [];
    for (let d = a; d <= b; d = addDays(d, 1)) list.push(d);
    return list;
  };
  const shown = range(from, to);
  const long = shown.filter((d) => hours(d) > LIMITS.dayHours);
  if (long.length > 0) warnings.push({ kind: "day", text: `${long.length === 1 ? formatDay(long[0]) : `${long.length} days`}: more than ${LIMITS.dayHours} hours of work a day` });

  // Days in a row that touch what is on the screen.
  let first = from;
  while (hours(addDays(first, -1)) > 0) first = addDays(first, -1);
  let run = 0;
  let longest = 0;
  for (let d = first; d <= to || hours(d) > 0; d = addDays(d, 1)) {
    run = hours(d) > 0 ? run + 1 : 0;
    longest = Math.max(longest, run);
  }
  if (longest > LIMITS.daysBetweenRest) warnings.push({ kind: "rest", text: `${longest} days in a row without a day off. At most ${LIMITS.daysBetweenRest} are allowed` });

  const monday = addDays(from, -((new Date(`${from}T00:00:00Z`).getUTCDay() + 6) % 7));
  let most = 0;
  for (let week = monday; week <= to; week = addDays(week, 7)) {
    // The three weeks that end with this one.
    most = Math.max(most, range(addDays(week, -14), addDays(week, 6)).reduce((sum, d) => sum + Math.min(hours(d), LIMITS.dayHours), 0) / 3);
  }
  if (most > LIMITS.weekHours) warnings.push({ kind: "week", text: `${round(most)} hours a week on average over 3 weeks. Above ${LIMITS.weekHours} is overtime` });

  for (const month of new Set(shown.map((d) => d.slice(0, 7)))) {
    const inMonth = range(`${month}-01`, addDays(`${addDays(`${month}-28`, 4).slice(0, 7)}-01`, -1));
    const overtime = inMonth.reduce((sum, d) => sum + Math.max(0, hours(d) - USUAL_HOURS), 0);
    if (overtime > LIMITS.monthOvertime) warnings.push({ kind: "overtime", text: `${round(overtime)} hours of overtime in ${monthName(month)}. At most ${LIMITS.monthOvertime} are allowed` });
  }
  return warnings;
}
/** The days to load for planWarnings. */
export const warningRange = (from: string, to: string) => {
  const [a, b] = [addDays(from, -20), addDays(to, 14)];
  const monthStart = `${from.slice(0, 7)}-01`;
  const monthEnd = addDays(`${addDays(`${to.slice(0, 7)}-28`, 4).slice(0, 7)}-01`, -1);
  return { from: a < monthStart ? a : monthStart, to: b > monthEnd ? b : monthEnd };
};

// ---------------------------------------------------------------- patterns

export const patternLength = (p: Pick<RosterPattern, "steps">) => p.steps.reduce((n, s) => n + s.days, 0);
/** "4 on, 3 off, 4 on N1" */
export const patternWords = (p: Pick<RosterPattern, "steps">, shifts: Pick<ShiftTime, "id" | "code">[]) =>
  p.steps.map((s) => [s.days, s.on ? "on" : "off", shifts.find((x) => x.id === s.shift_id)?.code].filter(Boolean).join(" ")).join(", ");
/** What each day of a pattern is, such as "Day 5: off". */
export const patternDays = (p: Pick<RosterPattern, "steps">) => p.steps.flatMap((s) => Array.from({ length: s.days }, (_, i) => `${s.on ? "on" : "off"} ${i + 1} of ${s.days}`));
export const kindOf = (shift: string, shifts: ShiftTime[]): Shift => (shift === "Night" ? "Night" : (shifts.find((s) => s.id === shift)?.kind ?? "Day"));
