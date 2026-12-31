import type { AttendanceReportRow, Shift } from "@/lib/database.types";
import type { LatLng } from "@/lib/geo";

/** One clock-in with a position. A worker with two shifts on a day has two. */
export type MapRecord = LatLng & {
  id: string;
  workerId: string;
  code: string;
  name: string;
  packageId: string;
  package: string;
  shift: Shift;
  day: string;
  at: string;
  outside: boolean;
  /** Not clocked out, and not marked as a missed clock-out. */
  stillIn: boolean;
};

/** Records that share a place on the map at one zoom. The position is their middle. */
export type Bubble = LatLng & { records: MapRecord[]; workers: number };

type Row = Pick<
  AttendanceReportRow,
  | "id" | "worker_id" | "worker_code" | "worker_name" | "package_id" | "package_code" | "shift" | "attendance_date"
  | "clock_in_at" | "clock_in_lat" | "clock_in_lng" | "clock_in_within_fence" | "clock_out_at" | "missed_clock_out"
>;

export const workersIn = (records: { workerId: string }[]) => new Set(records.map((r) => r.workerId)).size;

/** `unplaced` is how many workers cannot be on the map, such as on a day that a correction added. */
export function mapRecords(rows: Row[]): { records: MapRecord[]; unplaced: number } {
  const records: MapRecord[] = [];
  const without = new Set<string>();
  for (const r of rows) {
    if (r.clock_in_at === null || r.clock_in_lat === null || r.clock_in_lng === null) {
      without.add(r.worker_id);
      continue;
    }
    records.push({
      id: r.id, workerId: r.worker_id, code: r.worker_code, name: r.worker_name, packageId: r.package_id, package: r.package_code,
      shift: r.shift, day: r.attendance_date, at: r.clock_in_at, lat: Number(r.clock_in_lat), lng: Number(r.clock_in_lng),
      outside: r.clock_in_within_fence === false, stillIn: r.clock_out_at === null && !r.missed_clock_out,
    });
  }
  for (const r of records) without.delete(r.workerId);
  return { records, unplaced: without.size };
}

/** Map.groupBy is missing on phones and tablets from before 2024. */
function groupBy(records: MapRecord[], keyOf: (record: MapRecord) => string): Map<string, MapRecord[]> {
  const groups = new Map<string, MapRecord[]>();
  for (const r of records) {
    const key = keyOf(r);
    const own = groups.get(key);
    if (own) own.push(r);
    else groups.set(key, [r]);
  }
  return groups;
}

export type Count = { name: string; value: string; workers: number };

/** Workers per package or shift, by name. */
export function countBy(records: MapRecord[], key: "package" | "shift"): Count[] {
  const groups = groupBy(records, (r) => (key === "package" ? r.packageId : r.shift));
  return [...groups]
    .map(([value, own]) => ({ value, name: own[0][key], workers: workersIn(own) }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

/** In pixels. Grows with the headcount, but slowly, so that a big site does not cover the map. */
export const bubbleRadius = (workers: number) => Math.round(Math.min(34, 14 + 1.6 * Math.sqrt(workers)));

/** Closer than this, phones cannot tell two places apart, so a bubble is not split any more. */
export const CLOSEST_ZOOM = 18;

/** Where a point is on a flat map of the world at a zoom, in pixels. */
function pixel({ lat, lng }: LatLng, zoom: number) {
  const size = 256 * 2 ** zoom;
  const sin = Math.sin((lat * Math.PI) / 180);
  return { x: (size * (lng + 180)) / 360, y: size * (0.5 - Math.log((1 + sin) / (1 - sin)) / (4 * Math.PI)) };
}

function bubble(records: MapRecord[]): Bubble {
  const middle = (key: "lat" | "lng") => records.reduce((sum, r) => sum + r[key], 0) / records.length;
  return { records, workers: workersIn(records), lat: middle("lat"), lng: middle("lng") };
}

/** Bubbles that do not cover each other at this zoom, the largest first. */
export function bubblesAt(records: MapRecord[], zoom: number): Bubble[] {
  const cell = 2 * bubbleRadius(1);
  const cells = groupBy(records, (r) => {
    const { x, y } = pixel(r, zoom);
    return `${Math.floor(x / cell)} ${Math.floor(y / cell)}`;
  });
  const settled: (Bubble & { x: number; y: number })[] = [];
  const waiting = [...cells.values()];
  for (let own = waiting.pop(); own; own = waiting.pop()) {
    const next = bubble(own);
    const { x, y } = pixel(next, zoom);
    const covers = settled.findIndex((b) => Math.hypot(b.x - x, b.y - y) < bubbleRadius(b.workers) + bubbleRadius(next.workers));
    // The joined bubble is bigger and elsewhere, so it is checked again.
    if (covers === -1) settled.push({ ...next, x, y });
    else waiting.push([...settled.splice(covers, 1)[0].records, ...own]);
  }
  return settled.map(({ records, workers, lat, lng }) => ({ records, workers, lat, lng })).sort((a, b) => b.workers - a.workers);
}

/** The first zoom after `from` where these fall apart, or null when it is time to list them. */
export function splitZoom(records: MapRecord[], from: number): number | null {
  for (let zoom = Math.floor(from) + 1; zoom <= CLOSEST_ZOOM; zoom++) if (bubblesAt(records, zoom).length > 1) return zoom;
  return null;
}
