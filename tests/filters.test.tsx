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

it("keeps the first filter when a second is chosen before the page answers", () => {
  render(<Filters mode="range" packages={[{ id: PKG, name: "Lifting" }]} subPackages={[]} trades={["Rigger"]} />);
  fireEvent.change(screen.getByLabelText("Shift"), { target: { value: "Night" } });
  fireEvent.change(screen.getByLabelText("Package"), { target: { value: PKG } });

  fireEvent.change(screen.getByLabelText("Trade"), { target: { value: "Rigger" } });

  const last = new URL(visited.at(-1)!, "http://x").searchParams;
  expect(last.get("shift")).toBe("Night");
  expect(last.get("package")).toBe(PKG);
  expect(last.get("trade")).toBe("Rigger");
  expect(screen.getByLabelText<HTMLSelectElement>("Shift").value).toBe("Night");
});
