// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { RosterPlanner } from "@/components/admin/roster-planner";
import { ShiftsManager } from "@/components/admin/shifts-manager";
import type { GridDay, ListItem, Package, RosterPattern, ShiftTime } from "@/lib/database.types";

const actions = vi.hoisted(() => ({
  assignRoster: vi.fn(), copyRoster: vi.fn(), editRoster: vi.fn(), publishRoster: vi.fn(), removeRoster: vi.fn(), savePackageBriefing: vi.fn(), saveRosterNote: vi.fn(),
  applyPattern: vi.fn(), fillPatterns: vi.fn(), stopPattern: vi.fn(), loadRosterGrid: vi.fn(), saveRosterDays: vi.fn(), saveShift: vi.fn(), savePattern: vi.fn(), deleteShiftOrPattern: vi.fn(),
}));
const files = vi.hoisted(() => ({ readSheets: vi.fn(), excelSheets: vi.fn(), saveFile: vi.fn() }));
vi.mock("@/app/admin/roster-actions", () => actions);
vi.mock("@/app/admin/log-actions", () => ({ recordExport: vi.fn().mockResolvedValue({ ok: true }) }));
vi.mock("@/lib/table-file", () => files);
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
beforeEach(() => {
  Object.values(actions).forEach((a) => a.mockReset().mockResolvedValue({ ok: true, data: "Done" }));
  Object.values(files).forEach((a) => a.mockReset().mockResolvedValue({}));
});
afterEach(cleanup);

const shift = { id: "d1", code: "D1", name: "Day shift", kind: "Day", starts: "08:00:00", ends: "20:00:00", break_minutes: 60, is_active: true, created_at: "" } satisfies ShiftTime;
const fourThree = { id: "p43", name: "4 on 3 off", steps: [{ days: 4, on: true }, { days: 3, on: false }], is_active: true, created_at: "" } satisfies RosterPattern;
const worker = (id: string) => ({ id, worker_code: id.toUpperCase(), full_name: `Name ${id}`, trade: "Rigger", packages: ["LIFT"], named_employer: "Alpha", payout_company: "Alpha" });
const work = (by_pattern?: true): GridDay => ({ places: [{ shift: "Day", shift_id: "d1", package_id: "lift", role_id: "rig", note: "Helmet" }], ...(by_pattern && { by_pattern }) });
const grid: Record<string, Record<string, GridDay>> = {
  w1: { "2027-01-05": work(true), "2027-01-06": work(), "2027-01-07": { off: "Rest", by_pattern: true } },
  w2: { "2027-01-05": { off: "Off" } },
};
const open = () =>
  render(
    <AccessProvider value={{ allCompanies: true, companies: ["Alpha"] }}>
      <RosterPlanner
        from="2027-01-04" today="2027-01-05" grid={grid} warnings={{ w2: ["13 days in a row"] }} week={[{ day: "2027-01-05", workers: 1, to_publish: 2 }]} leave={[{ worker_id: "w2", from: "2027-01-08", to: "2027-01-08" }]}
        workers={[worker("w1"), worker("w2"), worker("w3")]} packages={[{ id: "lift", code: "LIFT", name: "Lifting", site: "North Yard", is_active: true } as Package]} subPackages={[]}
        trades={[{ id: "rig", name: "Rigger", is_active: true } as ListItem]} shifts={[shift]} patterns={[fourThree]} briefings={[]}
        following={[{ worker_id: "w1", pattern_id: "p43", from_day: "2027-01-05", filled_to: "2027-01-20" }]}
      />
    </AccessProvider>,
  );
const press = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const dialog = () => within(screen.getByRole("dialog"));

describe("the planner", () => {
  it("shows places, days off, leave and what was changed by hand, and locks days that are over", () => {
    open();
    expect(screen.getByRole("button", { name: "Name w1, Tue 5 Jan: Day shift (08:00 to 20:00), Lifting" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Name w1, Wed 6 Jan: Day shift (08:00 to 20:00), Lifting, changed by hand" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Name w1, Thu 7 Jan: Rest day" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Name w2, Fri 8 Jan: on approved leave" })).toBeTruthy();
    expect((screen.getByRole("button", { name: "Name w1, Mon 4 Jan: nothing planned" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("13 days in a row")).toBeTruthy();
  });
  it("finds those with hour limits to check", () => {
    open();
    press(/^Show/);
    fireEvent.click(screen.getByRole("checkbox", { name: "Hour limits to check" }));
    expect(screen.queryByText("Name w1")).toBeNull();
    expect(screen.getByText("Name w2")).toBeTruthy();
  });
  it("changes one day, moves it, and goes back to the pattern", async () => {
    open();
    press(/Name w1, Wed 6 Jan/);
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.saveRosterDays).toHaveBeenLastCalledWith([{ worker: "w1", day: "2027-01-06", places: [{ shift: "Day", shift_id: "d1", package_id: "lift", role_id: "rig", note: "Helmet" }] }]));
    press(/Name w1, Wed 6 Jan/);
    fireEvent.click(dialog().getByRole("radio", { name: /Move this day/ }));
    fireEvent.change(dialog().getByLabelText("Change places with"), { target: { value: "2027-01-07" } });
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.saveRosterDays).toHaveBeenLastCalledWith([expect.objectContaining({ day: "2027-01-07", places: work().places }), { worker: "w1", day: "2027-01-06", off: "Rest" }]));
    press(/Name w1, Wed 6 Jan/);
    fireEvent.click(dialog().getByRole("radio", { name: /Follow the pattern again/ }));
    fireEvent.click(dialog().getByRole("button", { name: "Save" }));
    await waitFor(() => expect(actions.saveRosterDays).toHaveBeenLastCalledWith([{ worker: "w1", day: "2027-01-06", follow: true }]));
  });
  it("gives ticked workers a pattern", async () => {
    open();
    fireEvent.click(screen.getByRole("checkbox", { name: "Tick Name w3" }));
    press("Give a pattern");
    fireEvent.change(dialog().getByLabelText("The first day is"), { target: { value: "5" } });
    fireEvent.change(dialog().getByLabelText("Package"), { target: { value: "lift" } });
    fireEvent.click(dialog().getByRole("button", { name: "Fill the roster" }));
    await waitFor(() => expect(actions.applyPattern).toHaveBeenCalledWith(["w3"], expect.objectContaining({ pattern_id: "p43", begin: "5", shift_id: "d1", package_id: "lift", from: "2027-01-06", to: "2027-04-07" }), false));
  });
  it("swaps two workers after showing what each gets", async () => {
    actions.loadRosterGrid.mockResolvedValue({ ok: true, data: grid });
    open();
    for (const w of ["w1", "w2"]) fireEvent.click(screen.getByRole("checkbox", { name: `Tick Name ${w}` }));
    press("Swap these two");
    expect(await dialog().findByText("D1 / LIFT; ".slice(0, 9), { exact: false, selector: "li:first-child span" })).toBeTruthy();
    fireEvent.change(dialog().getByLabelText("To"), { target: { value: "2027-01-05" } });
    await waitFor(() => expect(dialog().getAllByRole("listitem")).toHaveLength(1));
    fireEvent.click(dialog().getByRole("button", { name: "Swap" }));
    await waitFor(() => expect(actions.saveRosterDays).toHaveBeenCalledWith([
      { worker: "w2", day: "2027-01-05", places: [{ shift: "Day", shift_id: "d1", package_id: "lift", note: "Helmet" }] }, { worker: "w1", day: "2027-01-05", off: "Off" },
    ]));
  });
});

describe("the Excel upload", () => {
  const upload = async (...rows: (string | null)[][]) => {
    actions.loadRosterGrid.mockResolvedValue({ ok: true, data: grid });
    files.readSheets.mockResolvedValue([{ sheet: "Roster", data: [["Worker ID", "2027-01-05", "2027-01-06"], ...rows] }]);
    open();
    press("Upload Excel");
    fireEvent.change(dialog().getByLabelText("Excel file"), { target: { files: [new File(["x"], "roster.xlsx")] } });
  };
  it("shows every change before saving only those", async () => {
    await upload(["W1", "D1 / LIFT", "OFF"], ["W3", "DAY / LIFT", null]);
    expect(await dialog().findByText("This will change 2 days of 2 workers")).toBeTruthy();
    expect(dialog().getByText("D1 / LIFT → OFF")).toBeTruthy();
    fireEvent.click(dialog().getByRole("button", { name: "Save these changes" }));
    await waitFor(() => expect(actions.saveRosterDays).toHaveBeenCalledWith([{ worker: "w1", day: "2027-01-06", off: "Off" }, { worker: "w3", day: "2027-01-05", places: [{ shift: "Day", package_id: "lift" }] }]));
  });
  it("saves nothing while there is a mistake", async () => {
    await upload(["W1", "D7 / LIFT", "OFF"]);
    expect(await dialog().findByText("W1, 2027-01-05: no shift with the code D7.")).toBeTruthy();
    expect((dialog().getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe("the page of shifts and patterns", () => {
  const openLists = (allCompanies: boolean) => render(<AccessProvider value={{ allCompanies, companies: ["Alpha"] }}><ShiftsManager shifts={[shift]} patterns={[fourThree]} /></AccessProvider>);
  it("adds a pattern", async () => {
    openLists(true);
    expect(screen.getByText("08:00 to 20:00")).toBeTruthy();
    expect(screen.getByText("11.00")).toBeTruthy();
    press("Add pattern");
    fireEvent.change(dialog().getByLabelText("Name"), { target: { value: "433" } });
    fireEvent.click(dialog().getByRole("button", { name: "Add step" }));
    fireEvent.change(dialog().getByLabelText("Days of step 3"), { target: { value: "3" } });
    fireEvent.change(dialog().getByLabelText("Shift of step 3"), { target: { value: "d1" } });
    expect(dialog().getByText("Repeats after 10 days")).toBeTruthy();
    fireEvent.click(dialog().getByRole("button", { name: "Add pattern" }));
    await waitFor(() => expect(actions.savePattern).toHaveBeenCalledWith(null, { name: "433", is_active: true, steps: [{ days: 4, on: true, shift_id: null }, { days: 3, on: false, shift_id: null }, { days: 3, on: true, shift_id: "d1" }] }));
  });
  it("is read-only for an admin of some companies", () => {
    openLists(false);
    expect(screen.queryByRole("button")).toBeNull();
  });
});
