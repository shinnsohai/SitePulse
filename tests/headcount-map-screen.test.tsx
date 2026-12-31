// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { HeadcountMap } from "@/components/admin/headcount-map";
import type { MapRecord } from "@/lib/headcount-map";

// Leaflet needs a real browser. This stands for the map: it says what it was given, and lists it on a click.
vi.mock("@/components/admin/leaflet-map", () => ({
  BubbleMap: (p: { records: MapRecord[]; fences: { id: string }[]; onList: (r: MapRecord[]) => void }) => (
    <button onClick={() => p.onList(p.records)}>map {p.records.map((r) => r.code).join(" ")} circles {p.fences.map((f) => f.id).join(" ")}</button>
  ),
}));
let scrollTo: () => void;
beforeEach(() => {
  vi.stubGlobal("IntersectionObserver", class {
    constructor(seen: (e: { isIntersecting: boolean }[]) => void) { scrollTo = () => seen([{ isIntersecting: true }]); }
    observe() {}
    disconnect() {}
  });
});
afterEach(cleanup);

const record = (code: string, pack: string, change: Partial<MapRecord> = {}): MapRecord => ({
  id: code, workerId: code, code, name: `Name ${code}`, packageId: pack, package: pack, shift: "Day", day: "2027-01-04", at: "2027-01-04T00:05:00Z",
  lat: 1.45, lng: 103.79, outside: false, stillIn: true, ...change,
});
const fence = (id: string) => ({ id, lat: 1.45, lng: 103.79, radius: 500 });
const show = async () => {
  render(<HeadcountMap records={[record("W1", "LIFT"), record("W2", "LIFT", { stillIn: false }), record("W3", "PMT", { outside: true })]} unplaced={1} fences={[fence("LIFT"), fence("PMT"), fence("Q09")]} />);
  expect(screen.queryByText(/^map/)).toBeNull();
  act(() => scrollTo());
  return screen.findByText(/^map/);
};

it("loads once it is near, with everyone and the circles of their packages", async () => {
  expect((await show()).textContent).toBe("map W1 W2 W3 circles LIFT PMT");
  expect(screen.getByText("3 workers on the map. 1 worker without a position.")).toBeTruthy();
});

it("filters by package and by who is still clocked in", async () => {
  const map = await show();
  fireEvent.click(screen.getByRole("checkbox", { name: /^PMT/ }));
  expect(map.textContent).toBe("map W1 W2 circles LIFT");
  fireEvent.click(screen.getByRole("switch", { name: "Still clocked in" }));
  expect(map.textContent).toBe("map W1 circles LIFT");
  fireEvent.click(screen.getByRole("checkbox", { name: /^All packages/ }));
  expect(map.textContent).toBe("map W1 W3 circles LIFT PMT");
});

it("lists the workers of a bubble with a link to each record", async () => {
  fireEvent.click(await show());
  expect(await screen.findByRole("dialog", { name: "3 workers clocked in here" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Name W3 (W3)" }).getAttribute("href")).toBe("/admin/attendance?from=2027-01-04&to=2027-01-04&q=W3");
  expect(screen.getAllByText("Outside the site")).toHaveLength(1);
});
