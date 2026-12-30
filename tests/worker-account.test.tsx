// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { DeleteWorkerDialog, IdFields, ResetPinDialog } from "@/components/admin/worker-account";

const { deleteWorker, getWorkerRecords, resetPin } = vi.hoisted(() => ({
  deleteWorker: vi.fn(async () => ({ ok: true })), resetPin: vi.fn(async () => ({ ok: true })), getWorkerRecords: vi.fn(),
}));
vi.mock("@/app/admin/actions", () => ({ deleteWorker, getWorkerRecords, resetPin }));
afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const worker = { id: "w", worker_code: "G1234567X", full_name: "Ali", failed_attempts: 0, locked_until: null, must_change_pin: false };
const none = { attendance: 0, ppe: 0, leave: 0, certificates: 0, approvedMonths: 0 };
const input = (label: string | RegExp) => screen.getByLabelText(label) as HTMLInputElement;
const type = (label: string | RegExp, value: string) => fireEvent.change(input(label), { target: { value } });
const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;

describe("the FIN and Worker ID", () => {
  it("corrects both together while they are the same", () => {
    render(<IdFields fin="G1234576X" code="G1234576X" />);
    expect(screen.getByText(/last letter does not fit/)).toBeTruthy();
    type("FIN", "G1234567X");
    expect(input("Worker ID").value).toBe("G1234567X");
    expect(screen.queryByText(/last letter does not fit/)).toBeNull();
    expect(screen.getByText(/sign in with this new ID/)).toBeTruthy();
  });
  it("leaves another Worker ID alone", () => {
    render(<IdFields fin="G1234567X" code="A12" />);
    type("FIN", "S1234567D");
    expect(input("Worker ID").value).toBe("A12");
  });
});

describe("resetting a PIN", () => {
  it("shows the Worker ID and why they cannot sign in, and saves only the PIN", async () => {
    render(<ResetPinDialog worker={{ ...worker, failed_attempts: 3, must_change_pin: true }} onClose={() => {}} />);
    expect(screen.getByText("G1234567X")).toBeTruthy();
    expect(screen.getByText(/3 wrong PINs/)).toBeTruthy();
    type("New PIN", "2580");
    fireEvent.click(button("Save new PIN"));
    await waitFor(() => expect(resetPin).toHaveBeenCalledWith("w", "2580"));
  });
});

describe("deleting a worker", () => {
  it("says what goes along, and waits for the Worker ID", async () => {
    getWorkerRecords.mockResolvedValue({ ...none, attendance: 12, leave: 1 });
    render(<DeleteWorkerDialog worker={worker} onClose={() => {}} />);
    expect(await screen.findByText("12 attendance records, 1 leave request")).toBeTruthy();
    expect(button("Delete worker").disabled).toBe(true);
    type(/^Type G1234567X/, "g1234567x");
    fireEvent.click(button("Delete worker"));
    await waitFor(() => expect(deleteWorker).toHaveBeenCalledWith("w", "g1234567x"));
  });
  it("stops at an approved timecard", async () => {
    getWorkerRecords.mockResolvedValue({ ...none, approvedMonths: 1 });
    render(<DeleteWorkerDialog worker={worker} onClose={() => {}} />);
    expect(await screen.findByText(/A Super Admin must open it first/)).toBeTruthy();
    expect(button("Delete worker").disabled).toBe(true);
  });
});
