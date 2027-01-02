// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { HeldClockings } from "@/components/admin/held-clockings";

const { closeHeldClocking } = vi.hoisted(() => ({ closeHeldClocking: vi.fn(async () => ({ ok: true })) }));
vi.mock("@/app/admin/attendance-actions", () => ({}));
vi.mock("@/app/admin/actions", () => ({ closeHeldClocking }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

it("tells an admin what does not fit and why, and lets them close it", async () => {
  render(<HeldClockings total={1} clockings={[{
    id: "h", key: "k", worker_id: "w", worker_code: "W001", worker_name: "Ravi Kumar", side: "out", at: "2027-01-05T11:00:00Z", received_at: "2027-01-06T01:00:00Z",
    reason: "There is no open clock-in that this clock-out belongs to.", shift: null, package_name: null, sub_package_name: null, lat: 1.3, lng: 103.8,
    photo_url: null, photoLink: null, kiosk: "Main gate", done_at: null, done_by_name: null,
  }]} />);
  expect(screen.getByText(/Clock out, 0?5 Jan.*19:00.*Kiosk: Main gate/)).toBeTruthy();
  expect(screen.getByText(/no open clock-in/)).toBeTruthy();
  expect(screen.getByRole("link", { name: /Ravi Kumar/ }).getAttribute("href")).toContain("from=2027-01-05&to=2027-01-05&q=W001");
  fireEvent.click(screen.getByRole("button", { name: /as done/ }));
  await vi.waitFor(() => expect(closeHeldClocking).toHaveBeenCalledWith("h"));
});
