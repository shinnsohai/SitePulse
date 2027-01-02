// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { RosterManager } from "@/components/admin/roster-manager";
import { ClockPanel } from "@/components/worker/clock-panel";
import { RosterCards } from "@/components/worker/roster-cards";
import { decideClock } from "@/lib/clock-decision";
import type { Package, RosterPlace, SubPackage } from "@/lib/database.types";
import { LanguageProvider } from "@/lib/i18n/client";
import { cardsToShow, isElsewhere, joinDays, mondayOf, phoneIn, type RosterCard, rosteredPlace, rosterNow, withRoster } from "@/lib/roster";

const actions = vi.hoisted(() => ({
  assignRoster: vi.fn(), copyRoster: vi.fn(), editRoster: vi.fn(), publishRoster: vi.fn(), removeRoster: vi.fn(), savePackageBriefing: vi.fn(), saveRosterNote: vi.fn(),
}));
vi.mock("@/app/admin/roster-actions", () => actions);
vi.mock("@/app/worker/actions", () => ({ submitClock: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
beforeEach(() => Object.values(actions).forEach((a) => a.mockReset().mockResolvedValue({ ok: true, data: "Done" })));
afterEach(cleanup);

const lift: RosterPlace = { shift: "Day", package_id: "lift" };
const liftA: RosterPlace = { shift: "Day", package_id: "lift", sub_package_id: "a", role_id: "rigger" };
const night: RosterPlace = { shift: "Night", package_id: "csa", sub_package_id: "n" };
const choice = (shift: "Day" | "Night", packageId: string, subPackageId: string) => ({ shift, packageId, subPackageId });
const slot = (p: RosterPlace) => ({ shift: p.shift, packageId: p.package_id, subPackageId: p.sub_package_id ?? null });

describe("comparing a clock-in with the roster", () => {
  it("knows the place, any area when none was given, and says nothing without a roster", () => {
    expect(rosteredPlace([liftA], choice("Day", "lift", "a"))).toBe(liftA);
    expect(rosteredPlace([liftA], choice("Day", "lift", "b"))).toBe("elsewhere");
    expect(rosteredPlace([liftA], choice("Night", "lift", "a"))).toBe("elsewhere");
    expect(rosteredPlace([lift], choice("Day", "lift", "b"))).toBe(lift);
    expect(rosteredPlace([lift, liftA], choice("Day", "lift", "a"))).toBe(liftA);
    expect([rosteredPlace([], choice("Day", "lift", "a")), rosteredPlace(null, choice("Day", "lift", "a"))]).toEqual([null, null]);
  });
  it("saves and flags it without asking the worker again", () => {
    const decision = decideClock({
      now: new Date("2027-01-04T00:00:00Z"), shift: "Day", openRecord: null, position: { lat: 1, lng: 103, accuracy: 5 },
      site: { site_lat: null, site_lng: null, geofence_radius_m: 100 }, enrolledFace: Array(128).fill(0), liveFace: Array(128).fill(0), elsewhere: true,
    });
    expect(decision).toMatchObject({ askAgain: false, status: "Flagged", flagReason: "Clock In: Not as Rostered", reasons: [] });
  });
});

describe("what to choose now", () => {
  const days = [{ day: "2027-01-03", slots: [slot(night)] }, { day: "2027-01-04", slots: [slot(liftA)] }];
  const planned = (at: string, d = days) => rosterNow(d, new Date(at)).planned;
  it("is the day shift in the morning, and last night's shift just after midnight", () => {
    expect(planned("2027-01-04T07:30:00+08:00")).toEqual(choice("Day", "lift", "a"));
    expect(planned("2027-01-04T00:30:00+08:00")).toEqual(choice("Night", "csa", "n"));
  });
  it("is the night one of two shifts in the evening", () => {
    const both = [{ day: "2027-01-04", slots: [slot(liftA), slot(night)] }];
    expect([planned("2027-01-04T07:30:00+08:00", both)?.shift, planned("2027-01-04T19:30:00+08:00", both)?.shift]).toEqual(["Day", "Night"]);
  });
  it("leaves the choice between two places of one shift to the worker", () => {
    expect(planned("2027-01-04T07:30:00+08:00", [{ day: "2027-01-04", slots: [slot(liftA), slot({ ...night, shift: "Day" })] }])).toEqual(choice("Day", "", ""));
  });
  it("counts a package on the roster as the worker's own, but plans nothing that cannot be chosen here", () => {
    const scope = { packages: [{ id: "lift", name: "Lifting", site: null, assigned: false }], subPackages: [] };
    const at = new Date("2027-01-04T07:30:00+08:00");
    const here = withRoster(scope, { cards: [], days }, at);
    expect([here.packages[0].assigned, here.now.planned]).toEqual([true, choice("Day", "lift", "")]);
    expect(withRoster({ packages: [], subPackages: [] }, { cards: [], days }, at).now.planned).toBeNull();
    expect([isElsewhere(here.now, choice("Day", "csa", "n")), isElsewhere(here.now, choice("Day", "lift", "a")), isElsewhere(undefined, choice("Day", "csa", "n"))]).toEqual([true, false, false]);
  });
});

const place = { shift: "Day" as const, packageName: "Lifting", site: "North Yard", areaName: "Tower crane", role: "Rigger", place: "Gate 3", contact: "Mr Lim 9123 4567", precautions: { text: "ক্রেনের নিচে দাঁড়াবেন না", language: "bn" as const }, dayNote: { text: "Crane test at 10", language: "en" as const }, note: null };
const card = (from: string, more: Partial<RosterCard> = {}): RosterCard => ({ days: [{ day: from, publishedAt: `v-${from}` }], isChange: false, isRead: false, places: [place], ...more });

it("joins days in a row that are the same, and keeps what is read only for today and tomorrow", () => {
  expect(joinDays([{ day: "2027-01-04", same: "x" }, { day: "2027-01-05", same: "x" }, { day: "2027-01-07", same: "x" }, { day: "2027-01-08", same: "y" }]).map((g) => g.length)).toEqual([2, 1, 1]);
  const cards = [card("2027-01-03"), card("2027-01-04", { isRead: true }), card("2027-01-05", { isRead: true, places: [] }), card("2027-01-06", { isRead: true }), card("2027-01-09")];
  expect(cardsToShow(cards, "2027-01-04").map((c) => c.days[0].day)).toEqual(["2027-01-04", "2027-01-09"]);
  expect([mondayOf("2027-01-04"), mondayOf("2027-01-10"), mondayOf("2027-01-01")]).toEqual(["2027-01-04", "2027-01-04", "2026-12-28"]);
  expect([phoneIn("Mr Lim 9123 4567"), phoneIn("Ana, +65 9123-4567"), phoneIn("Block 12")]).toEqual(["91234567", "+6591234567", null]);
});

const inEnglish = (node: React.ReactNode) => render(<LanguageProvider language="en" phrases={{}}>{node}</LanguageProvider>);

it("shows the briefing, and sends which version was read", async () => {
  const onRead = vi.fn().mockResolvedValue({ ok: false, error: "Your roster has changed. Read it again." });
  const long = card("2027-01-04", { days: [{ day: "2027-01-04", publishedAt: "v1" }, { day: "2027-01-05", publishedAt: "v2" }] });
  inEnglish(<RosterCards cards={[long]} onRead={onRead} />);
  expect(screen.getByRole("heading", { name: "Mon 4 Jan - Tue 5 Jan" })).toBeTruthy();
  expect(screen.getByRole("link", { name: "Mr Lim 9123 4567" }).getAttribute("href")).toBe("tel:91234567");
  expect(screen.getByText("ক্রেনের নিচে দাঁড়াবেন না").lang).toBe("bn");
  fireEvent.click(screen.getByRole("button", { name: "I have read this" }));
  expect(await screen.findByRole("alert")).toBeTruthy();
  expect(onRead).toHaveBeenCalledWith(long.days);
});

it("fills in the roster's place, and warns before clocking in somewhere else", () => {
  const packages = [{ id: "lift", name: "Lifting", site: null, assigned: true }, { id: "csa", name: "CSA", site: null, assigned: true }];
  const subPackages = [{ id: "a", name: "Tower crane", package_id: "lift", assigned: true }, { id: "n", name: "Block N", package_id: "csa", assigned: false }];
  inEnglish(
    <ClockPanel worker={{ id: "w", name: "Ravi" }} packages={packages} subPackages={subPackages} openRecord={null} alerts={[]}
      now={{ planned: choice("Day", "lift", "a"), slots: { Day: [slot(liftA)], Night: [] } }} />,
  );
  const button = () => screen.getByRole("button", { name: "Clock In" }) as HTMLButtonElement;
  expect(button().disabled).toBe(false);
  expect(screen.queryByText(/not your place on the roster/)).toBeNull();
  fireEvent.change(screen.getByLabelText("Package"), { target: { value: "csa" } });
  fireEvent.change(screen.getByLabelText("Area (sub-package)"), { target: { value: "n" } });
  expect(screen.getByText(/not your place on the roster/)).toBeTruthy();
  expect(button().disabled).toBe(false);
});

describe("the roster page", () => {
  const pkg = (id: string, name: string) => ({ id, name, code: id, site: "North Yard", is_active: true }) as unknown as Package;
  const worker = (id: string, trade: string) => ({ id, worker_code: id.toUpperCase(), full_name: `Name ${id}`, trade, packages: ["lift"], named_employer: "Alpha", payout_company: "Alpha" });
  const row = (id: string, state: "new" | "sent", read: string | null = null) => ({
    worker_id: id, worker_code: id.toUpperCase(), worker_name: `Name ${id}`, trade: "Rigger", state, published_at: null, published_by_name: null, read_at: read, read_on: null,
    places: [{ id: `p-${id}`, shift: "Day" as const, shift_id: null, package_id: "lift", sub_package_id: null, role_id: "rigger", contact: null, note: null }],
  });
  const open = (day = "2027-01-05", allCompanies = true) =>
    render(
      <AccessProvider value={{ allCompanies, companies: ["Alpha"] }}>
        <RosterManager
          day={day} today="2027-01-05" rows={[row("w1", "new"), row("w2", "sent"), row("w3", "sent", "2027-01-04T10:00:00Z")]}
          week={[{ day: "2027-01-04", workers: 3, to_publish: 2, unread: 0 }, { day: "2027-01-05", workers: 3, to_publish: 1, unread: 1 }, { day: "2027-01-06", workers: 2, to_publish: 2, unread: 0 }]}
          notes={[]} briefings={[]} onLeave={["w5"]} workers={["w1", "w2", "w3", "w4", "w5"].map((w) => worker(w, "Rigger"))}
          packages={[pkg("lift", "Lifting"), pkg("csa", "CSA")]} subPackages={[{ id: "n", name: "Block N", code: "N", package_id: "csa", is_active: true } as unknown as SubPackage]} shifts={[]} trades={[{ id: "rigger", name: "Rigger", is_active: true, created_at: "" }]}
        />
      </AccessProvider>,
    );
  const button = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));

  it("offers those who are free, and assigns the ones ticked", async () => {
    open();
    expect(screen.getByText(/3 workers on the roster, 1 worker without a place, 1 on leave/)).toBeTruthy();
    button("Assign workers");
    const dialog = within(screen.getByRole("dialog"));
    expect(dialog.getAllByRole("checkbox", { name: /Name/ })).toHaveLength(1);
    fireEvent.click(dialog.getByRole("checkbox", { name: /Only those without a place/ }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /Name w4/ }));
    fireEvent.click(dialog.getByRole("checkbox", { name: /Name w5/ }));
    expect(dialog.getByText(/1 worker chosen here is on approved leave/)).toBeTruthy();
    fireEvent.change(dialog.getByLabelText("Package"), { target: { value: "csa" } });
    fireEvent.change(dialog.getByLabelText("Sub-package"), { target: { value: "n" } });
    fireEvent.click(dialog.getByRole("button", { name: "Assign 2 workers" }));
    await waitFor(() => expect(actions.assignRoster).toHaveBeenCalledWith("2027-01-05", ["w4", "w5"], expect.objectContaining({ shift: "Day", package_id: "csa", sub_package_id: "n" }), false));
  });
  it("moves ticked workers, or gives them a second place", async () => {
    open();
    fireEvent.click(screen.getByRole("checkbox", { name: "Tick Name w1" }));
    button("Move 1 worker");
    fireEvent.change(within(screen.getByRole("dialog")).getByLabelText("Package"), { target: { value: "csa" } });
    fireEvent.click(screen.getByRole("checkbox", { name: /Keep the place/ }));
    button("Save");
    await waitFor(() => expect(actions.assignRoster).toHaveBeenCalledWith("2027-01-05", ["w1"], expect.objectContaining({ package_id: "csa" }), true));
  });
  it("finds who has not read it", () => {
    open();
    fireEvent.click(screen.getByRole("button", { name: /Status/ }));
    fireEvent.click(screen.getByRole("checkbox", { name: "Not read yet" }));
    expect(screen.queryByText("Name w1")).toBeNull();
    expect(screen.getByText("Name w2")).toBeTruthy();
    expect(screen.queryByText("Name w3")).toBeNull();
  });
  it("copies last week only to days that are not over", async () => {
    open();
    button("Copy days");
    fireEvent.click(screen.getByRole("radio", { name: /All of last week/ }));
    button("Copy");
    await waitFor(() => expect(actions.copyRoster).toHaveBeenCalled());
    const pairs = actions.copyRoster.mock.calls[0][0];
    expect([pairs.length, pairs[0], pairs[5].to]).toEqual([6, { from: "2026-12-29", to: "2027-01-05" }, "2027-01-10"]);
  });
  it("publishes this day, or the changed days that are not over", async () => {
    open();
    button("Publish");
    fireEvent.click(screen.getByRole("radio", { name: /Every day of this week/ }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Publish" }));
    await waitFor(() => expect(actions.publishRoster).toHaveBeenCalledWith(["2027-01-05", "2027-01-06"]));
  });
  it("only shows a day that is over, and keeps the briefing to admins of all companies", () => {
    open("2027-01-04");
    for (const name of ["Assign workers", "Copy days", "Publish", /^Edit/]) expect(screen.queryByRole("button", { name })).toBeNull();
    cleanup();
    open("2027-01-05", false);
    expect(screen.queryByRole("button", { name: /Briefing/ })).toBeNull();
  });
});
