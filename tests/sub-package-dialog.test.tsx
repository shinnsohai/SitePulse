// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { SubPackageDialog } from "@/components/admin/sub-package-dialog";
import type { Package, ShiftTimes, SubPackage } from "@/lib/database.types";

afterEach(cleanup);
const packageHours = { day_start: "08:00:00", day_end: "20:00:00", night_start: "20:00:00", night_end: "08:00:00" };
const early = { day_start: "07:00:00", day_end: "19:00:00", night_start: "19:00:00", night_end: "07:00:00" };
const sub = { id: "s", package_id: "p", code: "B1", name: "FAB B1" } as SubPackage;
function open(own: ShiftTimes | null, existing: SubPackage | null = sub) {
  const onSubmit = vi.fn();
  render(<SubPackageDialog pkg={{ id: "p", name: "Lifting" } as Package} sub={existing} own={own} packageHours={packageHours} today="2027-01-04" pending={false} onClose={() => {}} onSubmit={onSubmit} />);
  return onSubmit;
}
const save = () => fireEvent.click(screen.getByRole("button", { name: "Save" }));
const type = (label: string, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

it("leaves the hours alone when only the name changes", () => {
  const onSubmit = open(null);
  expect(screen.getByText(/Day shift 08:00 to 20:00, night shift 20:00 to 08:00/)).toBeTruthy();
  type("Name", "FAB B2");
  save();
  expect(onSubmit).toHaveBeenCalledWith({ code: "B1", name: "FAB B2" }, null);
});

it("starts from the package's hours, and asks from which day the new ones count", () => {
  const onSubmit = open(null);
  fireEvent.click(screen.getByRole("switch", { name: "Same as the package" }));
  type("Day starts", "07:00");
  type("Count the new hours from", "2027-01-10");
  save();
  expect(onSubmit).toHaveBeenCalledWith({ code: "B1", name: "FAB B1" }, { from: "2027-01-10", hours: { day_start: "07:00", day_end: "20:00", night_start: "20:00", night_end: "08:00" } });
});

it("can follow the package again", () => {
  const onSubmit = open(early);
  expect((screen.getByLabelText("Day starts") as HTMLInputElement).value).toBe("07:00");
  fireEvent.click(screen.getByRole("switch", { name: "Same as the package" }));
  save();
  expect(onSubmit).toHaveBeenCalledWith({ code: "B1", name: "FAB B1" }, { from: "2027-01-04", hours: null });
});

it("counts the hours of a new sub-package from its first day", () => {
  const onSubmit = open(null, null);
  type("Name", "Roof");
  type("Code", "R");
  fireEvent.click(screen.getByRole("switch", { name: "Same as the package" }));
  expect(screen.queryByLabelText("Count the new hours from")).toBeNull();
  save();
  expect(onSubmit.mock.calls[0][1]).toEqual({ from: "2000-01-01", hours: { day_start: "08:00", day_end: "20:00", night_start: "20:00", night_end: "08:00" } });
});
