// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ClockPanel } from "@/components/worker/clock-panel";

// Mocked at the system edges only: camera, face models, GPS, router and server.
const { submitClock, captureFace, refresh } = vi.hoisted(() => ({
  submitClock: vi.fn(),
  captureFace: vi.fn(),
  refresh: vi.fn(),
}));
vi.mock("@/app/worker/actions", () => ({ submitClock }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh }) }));
const { keepClocking } = vi.hoisted(() => ({ keepClocking: vi.fn() }));
vi.mock("@/lib/offline-client", async (real) => ({ ...(await real<object>()), keepClocking }));
vi.mock("@/lib/geo-client", () => ({ getPosition: async () => ({ lat: 1.3, lng: 103.8, accuracy: 40 }) }));
vi.mock("@/lib/device-client", () => ({ readDevice: async () => '{"model":"SM-S911B"}' }));
vi.mock("@/lib/face-client", () => ({
  loadFaceApi: async () => ({}),
  lookForFace: async () => "one",
  captureFace,
}));

const openRecord = { shift: "Day", packageName: "Lifting", subPackageName: "L2", clockInAt: "2026-01-05T00:00:00Z" } as const;
const ravi = { id: "r", name: "Ravi Kumar" };
const scan = { photo: new Blob(["x"]), descriptor: [0.1] };
const wait = (ms: number) => act(() => new Promise((r) => setTimeout(r, ms)));

beforeEach(() => {
  vi.resetAllMocks();
  Object.defineProperty(navigator, "mediaDevices", {
    configurable: true,
    value: { getUserMedia: async () => ({ getTracks: () => [] }) },
  });
  HTMLMediaElement.prototype.play = async () => {};
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, value: 640 });
});
afterEach(cleanup);

const startClockOut = () => {
  render(<ClockPanel worker={ravi} packages={[]} subPackages={[]} openRecord={openRecord} alerts={[]} />);
  fireEvent.click(screen.getByRole("button", { name: /clock out/i }));
};

it("sends nothing when the worker cancels while the face is being checked", async () => {
  let finishScan: (result: typeof scan) => void = () => {};
  captureFace.mockReturnValue(new Promise((resolve) => (finishScan = resolve)));
  startClockOut();
  await vi.waitFor(() => expect(captureFace).toHaveBeenCalled(), 3000);

  fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
  finishScan(scan);
  await wait(50);

  expect(submitClock).not.toHaveBeenCalled();
  expect(screen.getByRole("button", { name: /clock out/i })).toBeTruthy();
});

it("does not claim to know the outcome when the signal drops while sending", async () => {
  captureFace.mockResolvedValue(scan);
  submitClock.mockRejectedValue(new TypeError("Failed to fetch"));
  startClockOut();

  const check = await screen.findByRole("button", { name: "Check now" }, { timeout: 3000 });
  expect(document.body.textContent).not.toMatch(/nothing was saved/i);
  fireEvent.click(check);
  expect(refresh).toHaveBeenCalled();
});

it("reloads the worker's real status when the server refuses", async () => {
  captureFace.mockResolvedValue(scan);
  submitClock.mockResolvedValue({ state: "error", error: "This shift was already clocked out." });
  startClockOut();

  await screen.findByText("This shift was already clocked out.", {}, { timeout: 3000 });
  expect(refresh).toHaveBeenCalled();
});

it("tells a worker who clocks out away from the site that it is saved and reported", async () => {
  captureFace.mockResolvedValue(scan);
  submitClock.mockResolvedValue({
    state: "saved",
    receipt: {
      type: "out", at: "2026-01-05T10:00:00Z", shift: "Day", packageName: "Lifting", subPackageName: "L2", lat: 1.4, lng: 103.8,
      distance: 1234, withinFence: false, locationUncertain: false, faceMatched: true, faceScore: 0.3, status: "Flagged", totalHours: 10,
    },
  });
  startClockOut();
  const notice = await screen.findByRole("alert", {}, { timeout: 3000 });
  expect(notice.textContent).toMatch(/outside the site/i);
  expect(notice.textContent).toContain("1.2 km");
  expect(notice.textContent).toMatch(/supervisor/i);
  expect(screen.getByText("Clocked out")).toBeTruthy();
});

it("shows a worker their own records from outside the site", () => {
  render(<ClockPanel worker={ravi} packages={[]} subPackages={[]} openRecord={null}
    alerts={[{ log_id: "a", side: "in", at: "2026-01-05T00:05:00Z", distance_m: 820, package_name: "Lifting" }]} />);
  expect(screen.getByRole("region", { name: /outside the site/i }).textContent).toMatch(/Clock in.*820 m/);
});

it("says the location was unclear, not outside, and sends the accuracy and phone", async () => {
  captureFace.mockResolvedValue(scan);
  submitClock.mockResolvedValue({
    state: "saved",
    receipt: {
      type: "out", at: "2026-01-05T10:00:00Z", shift: "Day", packageName: "Lifting", subPackageName: "L2", lat: 1.4, lng: 103.8,
      distance: 600, withinFence: true, locationUncertain: true, faceMatched: true, faceScore: 0.3, status: "Flagged", totalHours: 10,
    },
  });
  startClockOut();
  const notice = await screen.findByRole("alert", {}, { timeout: 3000 });
  expect(notice.textContent).toMatch(/not sure where you are/i);
  expect(document.body.textContent).not.toMatch(/outside/i);
  const sent: FormData = submitClock.mock.calls[0][0];
  expect(sent.get("accuracy")).toBe("40");
  expect(sent.get("device")).toContain("SM-S911B");
});

it("offers a worker's own packages first, and the others when asked", () => {
  const packages = [
    { id: "a", name: "Civil", site: "North Yard", assigned: false },
    { id: "b", name: "Lifting", site: "North Yard", assigned: true },
  ];
  const subPackages = [
    { id: "a1", name: "Level 1", package_id: "a", assigned: false },
    { id: "b1", name: "Level 2", package_id: "b", assigned: false },
    { id: "b2", name: "Level 3", package_id: "b", assigned: true },
  ];
  render(<ClockPanel worker={ravi} packages={packages} subPackages={subPackages} openRecord={null} alerts={[]} />);
  const names = (label: RegExp) =>
    [...(screen.getByLabelText(label) as HTMLSelectElement).options].slice(1).map((o) => o.text);
  expect(names(/^Package/)).toEqual(["Lifting"]);
  fireEvent.change(screen.getByLabelText(/^Package/), { target: { value: "b" } });
  expect(names(/^Area/)).toEqual(["Level 3", "Level 2"]);

  fireEvent.click(screen.getByRole("button", { name: /show other/i }));
  expect(names(/^Package/)).toEqual(["Lifting", "Civil"]);
  fireEvent.change(screen.getByLabelText(/^Package/), { target: { value: "a" } });
  expect(screen.getByText(/not one of your packages/i)).toBeTruthy();
});

it("offers every package to a worker who has none", () => {
  render(<ClockPanel worker={ravi} packages={[{ id: "a", name: "Civil", site: null, assigned: false }]} subPackages={[]} openRecord={null} alerts={[]} />);
  expect(screen.getByRole("option", { name: "Civil" })).toBeTruthy();
  expect(screen.queryByRole("button", { name: /show other/i })).toBeNull();
});

it("keeps the clocking on the phone when the signal drops, and sends it under the same key", async () => {
  captureFace.mockResolvedValue(scan);
  submitClock.mockRejectedValue(new TypeError("Failed to fetch"));
  keepClocking.mockResolvedValue(true);
  startClockOut();
  await screen.findByText("Saved on this phone", {}, { timeout: 3000 });
  const kept = keepClocking.mock.calls[0][0];
  expect(kept).toMatchObject({ who: "worker", worker: ravi, record: openRecord });
  expect(kept.form.get("key")).toBe(submitClock.mock.calls[0][0].get("key"));
  expect(screen.queryByText("Signal lost")).toBeNull();
});

it("does not try the server without internet, and lets a worker say that the phone is wrong", async () => {
  captureFace.mockResolvedValue(scan);
  keepClocking.mockResolvedValue(true);
  render(<ClockPanel worker={ravi} packages={[]} subPackages={[]} openRecord={null} alerts={[]} offline />);
  fireEvent.click(screen.getByRole("button", { name: "I need to clock out instead" }));
  fireEvent.click(screen.getByRole("button", { name: "Clock Out" }));
  await screen.findByText("Saved on this phone", {}, { timeout: 3000 });
  expect(submitClock).not.toHaveBeenCalled();
  expect(keepClocking.mock.calls[0][0].form.get("type")).toBe("out");
});
