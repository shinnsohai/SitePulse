import { describe, expect, it } from "vitest";
import { type MapRecord, bubblesAt, countBy, mapRecords, splitZoom } from "@/lib/headcount-map";

const row = (id: string, change = {}) => ({
  id, worker_id: `w${id}`, worker_code: `W00${id}`, worker_name: `Worker ${id}`, package_id: "p1", package_code: "LIFT", shift: "Day" as const,
  attendance_date: "2027-01-04", clock_in_at: "2027-01-04T00:00:00Z", clock_in_lat: 1.45, clock_in_lng: 103.79, clock_in_within_fence: true,
  clock_out_at: null, missed_clock_out: false, ...change,
});
const at = (id: string, lat: number, lng: number, change = {}): MapRecord => mapRecords([row(id, { clock_in_lat: lat, clock_in_lng: lng, ...change })]).records[0];

describe("records on the map", () => {
  it("counts apart the workers without a position, unless another record has one", () => {
    const none = { clock_in_lat: null, clock_in_lng: null };
    const { records, unplaced } = mapRecords([row("1"), row("2", none), row("3", { ...none, worker_id: "w1" })]);
    expect(records.map((r) => r.id)).toEqual(["1"]);
    expect(unplaced).toBe(1);
  });
  it("knows who is still clocked in and who was outside the site", () => {
    const { records } = mapRecords([row("1"), row("2", { clock_out_at: "2027-01-04T09:00:00Z" }), row("3", { missed_clock_out: true, clock_in_within_fence: false })]);
    expect(records.map((r) => r.stillIn)).toEqual([true, false, false]);
    expect(records.map((r) => r.outside)).toEqual([false, false, true]);
  });
  it("counts a worker with two shifts once in a package", () => {
    const two = [at("1", 1.45, 103.79), at("2", 1.45, 103.79, { worker_id: "w1", shift: "Night" })];
    expect(countBy(two, "package")).toEqual([{ value: "p1", name: "LIFT", workers: 1 }]);
    expect(countBy(two, "shift").map((c) => [c.name, c.workers])).toEqual([["Day", 1], ["Night", 1]]);
  });
});

describe("bubbles", () => {
  // Two spots about 550 m apart in the north, and one worker in the east.
  const north = [at("1", 1.45, 103.79), at("2", 1.45001, 103.79001), at("3", 1.455, 103.79)];
  const all = [...north, at("4", 1.35, 103.98)];
  const sizes = (records: MapRecord[], zoom: number) => bubblesAt(records, zoom).map((b) => b.workers);

  it("joins when zoomed out and splits when zoomed in", () => {
    expect(sizes(all, 7)).toEqual([4]);
    expect(sizes(all, 11)).toEqual([3, 1]);
    expect(sizes(all, 16)).toEqual([2, 1, 1]);
  });
  it("keeps every record at every zoom", () => {
    for (let zoom = 5; zoom < 20; zoom++) expect(bubblesAt(all, zoom).flatMap((b) => b.records.map((r) => r.id)).sort()).toEqual(["1", "2", "3", "4"]);
  });
  it("finds the zoom that splits a bubble, and says when none does", () => {
    const zoom = splitZoom(north, 11)!;
    expect(sizes(north, zoom - 1)).toEqual([3]);
    expect(sizes(north, zoom)).toEqual([2, 1]);
    expect(splitZoom(north.slice(0, 2), 11)).toBeNull();
    expect(splitZoom(north.slice(0, 1), 11)).toBeNull();
  });
  it("has none without records", () => expect(bubblesAt([], 11)).toEqual([]));
});
