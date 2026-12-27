// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { ExpandAll } from "@/components/admin/expand-all";
import { AdminNav } from "@/components/admin/nav";

vi.mock("@/app/admin/actions", () => ({ logoutAdmin: vi.fn() }));
vi.mock("next/navigation", () => ({ usePathname: () => "/admin/workers" }));
vi.mock("@/components/brand", () => ({ Brand: () => null }));
afterEach(cleanup);

it("collapses the side bar to icons that still have names, and remembers it", () => {
  render(<AdminNav alerts={3} name="Ana Admin" isSuper={false} collapsed={false} />);
  const bar = within(screen.getByRole("complementary"));
  expect(bar.getByRole("link", { name: "Workers" }).getAttribute("aria-current")).toBe("page");
  fireEvent.click(bar.getByRole("button", { name: "Collapse" }));
  expect(bar.getByRole("button", { name: "Expand side bar" }).getAttribute("aria-expanded")).toBe("false");
  expect(bar.getByRole("link", { name: "Notices" }).title).toBe("Notices");
  expect(bar.getByRole("link", { name: /Overview ?3 to look at/ })).toBeTruthy();
  expect(bar.getByRole("link", { name: /My account: ?Ana Admin/ }).title).toBe("My account: Ana Admin");
});

it("shows Companies, Admins and Logs only to a Super Admin", () => {
  const { rerender } = render(<AdminNav alerts={0} name="Ana Admin" isSuper={false} collapsed={false} />);
  const names = () => within(screen.getByRole("complementary")).getAllByRole("link").map((l) => l.textContent?.trim());
  expect(names()).not.toContain("Companies");
  expect(names()).not.toContain("Admins");
  expect(names()).not.toContain("Logs");
  rerender(<AdminNav alerts={0} name="Ana Admin" isSuper collapsed={false} />);
  expect(names()).toEqual(expect.arrayContaining(["Companies", "Admins"]));
  expect(names().at(-2)).toBe("Logs");
});

it("closes and opens every group, and leaves groups that a filter hides as they are", () => {
  const seen: string[][] = [];
  function Page() {
    const [closed, setClosed] = useState(["hidden"]);
    seen.push(closed);
    return <ExpandAll keys={["a", "b"]} closed={closed} onChange={setClosed} />;
  }
  render(<Page />);
  const button = (name: string) => screen.getByRole("button", { name }) as HTMLButtonElement;
  expect(button("Expand all").disabled).toBe(true);
  fireEvent.click(button("Collapse all"));
  expect(seen.at(-1)).toEqual(["hidden", "a", "b"]);
  expect(button("Collapse all").disabled).toBe(true);
  fireEvent.click(button("Expand all"));
  expect(seen.at(-1)).toEqual(["hidden"]);
});
