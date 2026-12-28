// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import type { CertificateRow } from "@/lib/database.types";
import type { TradeCounts } from "@/lib/trades";

const calls = vi.hoisted(() => ({ moveWorkers: vi.fn(), mergeTrades: vi.fn(), deleteItem: vi.fn(), startCertificateDownload: vi.fn(), makeZips: vi.fn() }));
vi.mock("@/app/admin/actions", () => ({ ...calls, saveListItem: vi.fn(), setItemActive: vi.fn() }));
vi.mock("@/app/admin/log-actions", () => ({ startCertificateDownload: calls.startCertificateDownload, recordExport: vi.fn() }));
vi.mock("@/lib/make-zip", () => ({ makeZips: calls.makeZips }));

import { CertificatesManager } from "@/components/admin/certificates-manager";
import { TradeWorkers } from "@/components/admin/trade-workers";
import { TradesManager } from "@/components/admin/trades-manager";

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});
const trade = (id: string, name: string, more: Partial<TradeCounts> = {}): TradeCounts => ({
  id, name, is_active: true, active: 0, inactive: 0, onSite: 0, expired: 0, expiring: 0, records: 0, firstDay: null, lastDay: null, ...more,
});
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;

it("offers a merge for a trade in use, and says what changes before doing it", async () => {
  calls.mergeTrades.mockResolvedValue({ ok: true });
  render(<TradesManager trades={[trade("a", "Pipe Fitter"), trade("b", "Pipefitter", { active: 2, records: 30 }), trade("c", "Old", { is_active: false })]} />);
  fireEvent.click(button("Delete Pipefitter"));
  expect(screen.getByRole("dialog").textContent).toContain("2 workers and 30 attendance records use it");
  fireEvent.click(button("Merge instead"));
  expect(calls.deleteItem).not.toHaveBeenCalled();
  expect(button("Merge").disabled).toBe(true);
  // Neither itself nor one that is switched off.
  expect(within(screen.getByLabelText("Keep this trade")).getAllByRole("option").map((o) => o.textContent)).toEqual(["Choose trade", "Pipe Fitter"]);
  fireEvent.change(screen.getByLabelText("Keep this trade"), { target: { value: "a" } });
  expect(screen.getByRole("alert").textContent).toContain("cannot be undone");
  fireEvent.click(button("Merge"));
  await waitFor(() => expect(calls.mergeTrades).toHaveBeenCalledWith("b", "a"));
});

it("moves only the workers who are ticked", async () => {
  calls.moveWorkers.mockResolvedValue({ ok: true });
  const worker = (id: string, full_name: string) => ({ id, worker_code: id, full_name, is_active: true, onSite: false, expired: 0, expiring: 0 });
  render(<TradeWorkers trade={trade("a", "Rigger", { active: 3 })} workers={[worker("W1", "Ana"), worker("W2", "Ben"), worker("W3", "Bo")]} others={[{ id: "b", name: "Welder" }]} />);
  expect(button("Tick workers to move them").disabled).toBe(true);
  fireEvent.change(screen.getByLabelText("Find a worker"), { target: { value: "b" } });
  fireEvent.click(screen.getByLabelText("Tick everyone shown"));
  fireEvent.click(button("Move 2 workers"));
  fireEvent.change(screen.getByLabelText("New trade"), { target: { value: "b" } });
  fireEvent.click(button("Move"));
  await waitFor(() => expect(calls.moveWorkers).toHaveBeenCalledWith(["W2", "W3"], "b"));
});

const cert = (id: string, worker: string, more: Partial<CertificateRow> = {}) =>
  ({
    id, worker_id: worker, worker_code: worker, worker_name: `Name ${worker}`, trade: "Rigger", certificate: "Hot Work", worker_is_active: true,
    files: [`${id}.pdf`], expires_on: "2028-01-31", no_expiry: false, status: "Accepted", ...more,
  }) as CertificateRow;
const page = (records: CertificateRow[]) =>
  render(<CertificatesManager records={records} certificates={[]} workers={[]} today="2026-12-28" initial={{ show: [], certificates: [], trades: [], search: "" }} />);

it("downloads the files of the ticked workers, after the log has it", async () => {
  calls.startCertificateDownload.mockResolvedValue({ ok: true, data: { "2.pdf": "link" } });
  calls.makeZips.mockResolvedValue({ missing: 0 });
  page([cert("1", "W1"), cert("2", "W2"), cert("3", "W2", { files: [] }), cert("4", "W2", { status: "Waiting" })]);
  fireEvent.click(screen.getByLabelText("Tick Name W2, Hot Work, for download", { selector: "tr:nth-child(2) input" }));
  fireEvent.click(button("Download files of 1 worker"));
  const text = screen.getByRole("dialog").textContent;
  expect(text).toContain("1 file from 1 worker");
  expect(text).toContain("1 certificate without a file");
  expect(text).toContain("1 certificate waiting for a check is left out");
  fireEvent.click(button("Download ZIP"));
  await waitFor(() => expect(calls.makeZips).toHaveBeenCalledOnce());
  expect(calls.startCertificateDownload.mock.calls[0][0]).toMatchObject({ workers: 1, paths: ["2.pdf"] });
});

it("makes no ZIP when the log refuses, and none when there is nothing in it", async () => {
  calls.startCertificateDownload.mockResolvedValue({ ok: false, error: "No log" });
  page([cert("1", "W1")]);
  fireEvent.click(button("Download files"));
  fireEvent.click(button("Download ZIP"));
  await waitFor(() => expect(button("Download ZIP").disabled).toBe(false));
  expect(calls.startCertificateDownload).toHaveBeenCalledOnce();
  expect(calls.makeZips).not.toHaveBeenCalled();
  cleanup();
  page([cert("1", "W1", { files: [] })]);
  fireEvent.click(button("Download files"));
  expect(button("No files to download").disabled).toBe(true);
});
