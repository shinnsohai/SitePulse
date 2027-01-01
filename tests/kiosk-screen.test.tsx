// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { KiosksManager } from "@/components/admin/kiosks-manager";
import { KioskPanel } from "@/components/worker/kiosk-panel";

// Mocked at the system edges only: camera, face models, GPS, router and server.
const server = vi.hoisted(() => ({ findByFace: vi.fn(), findByText: vi.fn(), openPerson: vi.fn(), submitKioskClock: vi.fn(), logoutKiosk: vi.fn(), closeWorkerPages: vi.fn() }));
const { captureFace } = vi.hoisted(() => ({ captureFace: vi.fn() }));
vi.mock("@/app/worker/kiosk/actions", () => server);
vi.mock("@/app/worker/actions", () => ({ submitClock: vi.fn(), chooseLanguage: vi.fn() }));
vi.mock("@/app/admin/kiosk-actions", () => ({}));
// Outside Next.js, an imported picture has no size.
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }), usePathname: () => "/worker/kiosk" }));
const { keepClocking, readCopy } = vi.hoisted(() => ({ keepClocking: vi.fn(), readCopy: vi.fn() }));
vi.mock("@/lib/offline-client", async (real) => ({ ...(await real<object>()), keepClocking, readCopy }));
vi.mock("@/lib/geo-client", () => ({ getPosition: async () => ({ lat: 1.3, lng: 103.8, accuracy: 10 }) }));
vi.mock("@/lib/device-client", () => ({ readDevice: async () => "{}" }));
vi.mock("@/lib/face-client", () => ({ loadFaceApi: async () => ({}), lookForFace: async () => "one", captureFace }));

const scan = { photo: new Blob(["x"]), descriptor: [0.1] };
const ravi = {
  id: "r", code: "W001", name: "Ravi Kumar", hasFace: true, openRecord: null,
  packages: [{ id: "p", name: "Lifting", site: "North", assigned: true }],
  subPackages: [{ id: "s", name: "Level 2", package_id: "p", assigned: false }],
};
const receipt = {
  type: "in", at: "2027-01-05T00:00:00Z", shift: "Day", packageName: "Lifting", subPackageName: "Level 2", lat: 1.3, lng: 103.8,
  distance: 5, withinFence: true, locationUncertain: false, faceMatched: true, faceScore: 0.3, status: "Clocked In", totalHours: null,
};
const tap = (name: string | RegExp) => fireEvent.click(screen.getByRole("button", { name }));
const open = () => render(<KioskPanel name="Main gate" packages={["Lifting"]} workerSignedIn={false} />);

beforeEach(() => {
  vi.resetAllMocks();
  captureFace.mockResolvedValue(scan);
  Object.defineProperty(navigator, "mediaDevices", { configurable: true, value: { getUserMedia: async () => ({ getTracks: () => [] }) } });
  HTMLMediaElement.prototype.play = async () => {};
  Object.defineProperty(HTMLVideoElement.prototype, "videoWidth", { configurable: true, value: 640 });
});
afterEach(() => {
  vi.useRealTimers();
  cleanup();
});

it("recognises a face, asks who it is, and clocks in with that photo", async () => {
  server.findByFace.mockResolvedValue({ state: "ok", person: ravi });
  server.submitKioskClock.mockResolvedValue({ state: "saved", receipt });
  open();
  tap("Scan my face");
  await screen.findByText("Is this you?", {}, { timeout: 3000 });
  expect(server.submitKioskClock).not.toHaveBeenCalled();
  tap("Yes");
  // The only package and area are chosen already.
  tap("Day");
  tap("Clock In");
  await screen.findByText("Clocked in");
  const [id, form] = server.submitKioskClock.mock.calls[0];
  expect(id).toBe("r");
  expect([form.get("type"), form.get("shift"), form.get("packageId"), form.get("subPackageId")]).toEqual(["in", "Day", "p", "s"]);
  expect(captureFace).toHaveBeenCalledTimes(1);
  tap("Done");
  expect(screen.getByRole("button", { name: "Scan my face" })).toBeTruthy();
});

it("lets someone who is not recognised find their name, and clock out", async () => {
  server.findByFace.mockResolvedValue({ state: "ok", person: null });
  server.findByText.mockResolvedValue({ state: "ok", people: [{ id: "r", code: "W001", name: "Ravi Kumar" }], more: false });
  server.openPerson.mockResolvedValue({ state: "ok", person: { ...ravi, openRecord: { shift: "Day", packageName: "Lifting", subPackageName: "Level 2", clockInAt: "2027-01-05T00:00:00Z" } } });
  server.submitKioskClock.mockResolvedValue({ state: "warning", reasons: ["Low Face Match"], distance: 5 });
  open();
  tap("Scan my face");
  await screen.findByText(/could not recognise you/i, {}, { timeout: 3000 });
  const box = screen.getByRole("searchbox");
  fireEvent.change(box, { target: { value: "ra" } });
  await act(() => new Promise((r) => setTimeout(r, 400)));
  expect(server.findByText).not.toHaveBeenCalled();
  fireEvent.change(box, { target: { value: "rav" } });
  fireEvent.click(await screen.findByRole("button", { name: /Ravi Kumar/ }));
  fireEvent.click(await screen.findByRole("button", { name: "Clock Out" }));
  // Someone else's name: nothing is saved yet.
  await screen.findByText("Your face does not match the photo we have.");
  expect(server.submitKioskClock.mock.calls[0][1].get("type")).toBe("out");
  expect(server.submitKioskClock.mock.calls[0][1].get("acceptFlag")).toBeNull();
});

it("forgets a person who walked away", async () => {
  server.findByFace.mockResolvedValue({ state: "ok", person: ravi });
  vi.useFakeTimers({ shouldAdvanceTime: true });
  open();
  tap("Scan my face");
  await screen.findByText("Is this you?", {}, { timeout: 5000 });
  act(() => void vi.advanceTimersByTime(61_000));
  expect(screen.queryByText("Ravi Kumar")).toBeNull();
  expect(screen.getByRole("button", { name: "Scan my face" })).toBeTruthy();
});

it("says so when the signal drops while saving, and closes pages a worker left open", async () => {
  server.closeWorkerPages.mockResolvedValue(undefined);
  server.findByFace.mockResolvedValue({ state: "ok", person: ravi });
  server.submitKioskClock.mockRejectedValue(new TypeError("Failed to fetch"));
  render(<KioskPanel name="Main gate" packages={["Lifting"]} workerSignedIn />);
  expect(server.closeWorkerPages).toHaveBeenCalled();
  tap("Scan my face");
  await screen.findByText("Is this you?", {}, { timeout: 3000 });
  tap("Yes");
  tap("Day");
  tap("Clock In");
  await screen.findByText("Signal lost");
});

it("shows admins each kiosk with its packages and phones", () => {
  render(<KiosksManager packages={[{ id: "p", name: "Lifting", site: "North", is_active: true }]} kiosks={[{
    id: "k", code: "GATE-1", name: "Main gate", isActive: true, isLocked: true, packages: ["p"],
    phones: [{ device_id: "00000000-0000-4000-8000-0000000000a1", kiosk_id: "k", label: "Galaxy, Chrome", signed_in_at: "2027-01-05T00:00:00Z", last_used_at: "2027-01-05T00:00:00Z" }],
  }]} />);
  for (const text of ["GATE-1", "North > Lifting", /Last used/, /Locked/]) expect(screen.getByText(text)).toBeTruthy();
  tap("Switch off Main gate");
  expect(screen.getByRole("dialog").textContent).toMatch(/phones are signed out/);
});

it("works from its own list without internet", async () => {
  keepClocking.mockResolvedValue(true);
  const { packages, subPackages, ...person } = ravi;
  render(<KioskPanel name="Main gate" packages={["Lifting"]} workerSignedIn={false} offline={{ ticket: "t", name: "Main gate", packages, subPackages, people: [person] }} />);
  expect(screen.queryByRole("button", { name: "Scan my face" })).toBeNull();
  tap("Find my name");
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "w00" } });
  tap(/Ravi Kumar/);
  tap("Day");
  tap("Clock In");
  await screen.findByText("Saved on this phone", {}, { timeout: 3000 });
  expect(keepClocking.mock.calls[0][0]).toMatchObject({ who: "kiosk", worker: { id: "r" }, record: { shift: "Day", packageName: "Lifting", subPackageName: "Level 2" } });
  for (const call of Object.values(server)) expect(call).not.toHaveBeenCalled();
});

it("carries on from its own list when the internet drops halfway", async () => {
  const { packages, subPackages, ...person } = ravi;
  readCopy.mockResolvedValue({ ticket: "t", name: "Main gate", packages, subPackages, people: [person] });
  server.findByFace.mockRejectedValue(new TypeError("Failed to fetch"));
  open();
  tap("Scan my face");
  await screen.findByText("No internet. Find your name instead.", {}, { timeout: 3000 });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "ravi" } });
  expect(screen.getByRole("button", { name: /Ravi Kumar/ })).toBeTruthy();
});
