// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AccessProvider } from "@/components/admin/access";
import { ClockOutRules } from "@/components/admin/clock-out-rules";
import type { ClockOutRule } from "@/lib/database.types";

const actions = vi.hoisted(() => ({ saveClockOutRule: vi.fn() }));
vi.mock("@/app/admin/timecard-actions", () => actions);
vi.mock("sonner", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
beforeEach(() => void actions.saveClockOutRule.mockReset().mockResolvedValue({ ok: true }));
afterEach(cleanup);

const worker = (id: string, full_name: string, packages: string[]) => ({ id, worker_code: id.toUpperCase(), full_name, trade: "Rigger", packages, named_employer: "Alpha", payout_company: null });
const rule = (worker_id: string | null, from_date: string, minutes: number | null): ClockOutRule => ({ id: `${worker_id} ${from_date}`, worker_id, from_date, minutes });
const page = (allCompanies = true) => (
  <AccessProvider value={{ allCompanies, companies: ["Alpha"] }}>
    <ClockOutRules
      today="2027-01-05" packages={[{ code: "P1", name: "One" }]}
      workers={[worker("w1", "Ali Test", ["P1"]), worker("w2", "Bo Test", ["P1"]), worker("w3", "Cy Test", [])]}
      rules={[rule(null, "2000-01-01", 0), rule(null, "2027-01-01", 10), rule("w2", "2027-01-02", 5), rule("w2", "2027-02-01", null), rule("w3", "2026-12-01", 15), rule("w3", "2027-01-03", null)]}
    />
  </AccessProvider>
);
const button = (name: string | RegExp) => screen.getByRole("button", { name }) as HTMLButtonElement;
const row = (name: string) => screen.getByRole("checkbox", { name: `Tick ${name}` }).closest("tr")!.textContent;

it("shows the rule of everyone and of each worker today, and what starts later", () => {
  render(page());
  expect(screen.getByText("Everyone: up to 10 minutes early")).toBeTruthy();
  expect(row("Ali Test")).toMatch(/As everyone$/);
  expect(row("Bo Test")).toMatch(/Up to 5 minutes earlyFrom 1 Feb 2027: as everyone$/);
  expect(row("Cy Test")).toMatch(/As everyone$/);
});

it("sets one rule for the ticked workers, and never for those a filter hides", async () => {
  render(page());
  expect(button("Set rule").disabled).toBe(true);
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick everyone shown" }));
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "bo" } });
  fireEvent.change(screen.getByRole("searchbox"), { target: { value: "" } });
  fireEvent.click(screen.getByRole("checkbox", { name: "Tick Cy Test" }));
  fireEvent.click(button("Set rule for 2 workers"));
  const dialog = within(await screen.findByRole("dialog"));
  fireEvent.change(dialog.getByLabelText("Minutes early, at most"), { target: { value: "12" } });
  fireEvent.click(dialog.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(actions.saveClockOutRule).toHaveBeenCalledWith({ workers: ["w1", "w2"], from: "2027-01-05", minutes: "12" }));
  await waitFor(() => expect(button("Set rule").disabled).toBe(true));

  fireEvent.click(screen.getByRole("checkbox", { name: "Tick everyone shown" }));
  fireEvent.change(screen.getByRole("combobox", { name: "Rule" }), { target: { value: "own" } });
  fireEvent.click(button("Set rule for 1 worker"));
  const again = within(await screen.findByRole("dialog"));
  fireEvent.click(again.getByRole("radio", { name: "The same as everyone" }));
  fireEvent.click(again.getByRole("button", { name: "Save" }));
  await waitFor(() => expect(actions.saveClockOutRule).toHaveBeenLastCalledWith({ workers: ["w2"], from: "2027-01-05", minutes: null }));
});

it("lets only those who look after all companies change the rule for everyone", async () => {
  const { unmount } = render(page(false));
  expect(screen.queryByRole("button", { name: "Change for everyone" })).toBeNull();
  unmount();
  render(page());
  fireEvent.click(button("Change for everyone"));
  fireEvent.click(within(await screen.findByRole("dialog")).getByRole("button", { name: "Save" }));
  await waitFor(() => expect(actions.saveClockOutRule).toHaveBeenCalledWith({ workers: null, from: "2027-01-05", minutes: "10" }));
});
