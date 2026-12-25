// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { use, useState } from "react";
import { afterEach, expect, it, vi } from "vitest";
import { Filters } from "@/components/admin/filters";

const { visited } = vi.hoisted(() => ({ visited: [] as string[] }));
// Like a slow connection: navigation starts, stays pending and never commits.
vi.mock("next/navigation", () => ({
  usePathname: () => "/admin/attendance",
  useSearchParams: () => new URLSearchParams("from=2026-01-05&to=2026-01-05"),
  useRouter: () => {
    const [loading, setLoading] = useState<Promise<void> | null>(null);
    if (loading) use(loading);
    return {
      refresh: () => {},
      replace: (url: string) => {
        visited.push(url);
        setLoading(new Promise(() => {}));
      },
    };
  },
}));
afterEach(cleanup);

const PKG = "00000000-0000-4000-8000-000000000001";

it("keeps every ticked filter when another is ticked before the page answers", async () => {
  render(<Filters mode="range" packages={[{ id: PKG, name: "Lifting", site: null }]} subPackages={[]} trades={["Rigger"]} />);
  const tick = async (filter: string, option: string) => {
    fireEvent.click(screen.getByRole("button", { name: new RegExp(`^${filter}`) }));
    fireEvent.click(await screen.findByRole("checkbox", { name: option }));
  };
  await tick("Shift", "Night");
  fireEvent.click(screen.getByRole("checkbox", { name: "Day" }));
  await tick("Package", "Lifting");

  await tick("Trade", "Rigger");

  const last = new URL(visited.at(-1)!, "http://x").searchParams;
  expect(last.getAll("shift")).toEqual(["Night", "Day"]);
  expect(last.get("package")).toBe(PKG);
  expect(last.get("trade")).toBe("Rigger");
  expect(screen.getByRole("button", { name: /^Shift/ }).textContent).toContain("2 chosen");
});
