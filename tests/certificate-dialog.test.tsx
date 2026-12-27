// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CertificateRow } from "@/lib/database.types";

const { decideCertificate, getCertificate } = vi.hoisted(() => ({ decideCertificate: vi.fn(), getCertificate: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: () => {} }) }));
vi.mock("@/app/admin/actions", () => ({
  decideCertificate, getCertificate, addCertificate: vi.fn(), editCertificate: vi.fn(), endCertificate: vi.fn(), deleteCertificate: vi.fn(), startCertificateUpload: vi.fn(),
}));

import { CertificateDialog } from "@/components/admin/certificate-dialogs";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const waiting = {
  id: "c1", worker_id: "w1", permit_id: "p1", files: [], expires_on: "2028-01-31", no_expiry: false, status: "Waiting", decision_note: null,
  decided_at: null, decided_by_name: null, sent_by_worker: true, created_at: "2026-12-26T01:00:00Z", ended_at: null,
  certificate: "Hot Work", worker_code: "W001", worker_name: "Tan Wei Ming",
} as unknown as CertificateRow;

it("accepts a certificate with the date the admin read on it, and rejects one only with a reason", async () => {
  getCertificate.mockResolvedValue({ ...waiting, history: [], links: {} });
  decideCertificate.mockResolvedValue({ ok: true });
  render(<CertificateDialog certificate={waiting} today="2026-12-26" onClose={() => {}} />);
  const reject = (await screen.findByRole("button", { name: "Reject" })) as HTMLButtonElement;
  expect(reject.disabled).toBe(true);

  fireEvent.change(screen.getByLabelText("Expiry date"), { target: { value: "2027-01-31" } });
  fireEvent.click(screen.getByRole("button", { name: "Accept" }));
  await waitFor(() => expect(decideCertificate).toHaveBeenCalledOnce());
  expect(JSON.stringify(decideCertificate.mock.calls[0])).toContain("2027-01-31");

  await waitFor(() => expect((screen.getByLabelText("Reason, if you reject it") as HTMLInputElement).disabled).toBe(false));
  fireEvent.change(screen.getByLabelText("Reason, if you reject it"), { target: { value: "Page 2 is missing" } });
  fireEvent.click(screen.getByRole("button", { name: "Reject" }));
  await waitFor(() => expect(decideCertificate).toHaveBeenCalledTimes(2));
  expect(JSON.stringify(decideCertificate.mock.calls[1])).toContain("Page 2 is missing");
});
