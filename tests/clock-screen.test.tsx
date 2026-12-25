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
vi.mock("@/lib/geo-client", () => ({ getPosition: async () => ({ lat: 1.3, lng: 103.8 }) }));
vi.mock("@/lib/face-client", () => ({
  loadFaceApi: async () => ({}),
  lookForFace: async () => "one",
  captureFace,
}));

const openRecord = { shift: "Day", packageName: "Lifting", subPackageName: "L2", clockInAt: "2026-01-05T00:00:00Z" } as const;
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
  render(<ClockPanel packages={[]} subPackages={[]} openRecord={openRecord} alerts={[]} />);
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
      distance: 1234, withinFence: false, faceMatched: true, faceScore: 0.3, status: "Flagged", totalHours: 10,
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
  render(<ClockPanel packages={[]} subPackages={[]} openRecord={null}
    alerts={[{ log_id: "a", side: "in", at: "2026-01-05T00:05:00Z", distance_m: 820, package_name: "Lifting" }]} />);
  expect(screen.getByRole("region", { name: /outside the site/i }).textContent).toMatch(/Clock in.*820 m/);
});
