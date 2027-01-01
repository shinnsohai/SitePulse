// @vitest-environment jsdom
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import AdminLoginPage from "@/app/admin/login/page";
import WorkerLoginPage from "@/app/worker/login/page";
import { LanguageProvider } from "@/lib/i18n/client";
import { PHRASES } from "@/lib/i18n/phrases";
import { createTranslator } from "@/lib/i18n/translator";

const zh = Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p.zh]));
vi.mock("next/navigation", () => ({ redirect: vi.fn(), usePathname: () => "/worker/login" }));
vi.mock("@/app/worker/actions", () => ({ loginWorker: vi.fn(), chooseLanguage: vi.fn() }));
vi.mock("@/app/admin/actions", () => ({ loginAdmin: vi.fn() }));
vi.mock("@/lib/face-client", () => ({ fetchFaceFilesEarly: vi.fn() }));
vi.mock("@/lib/worker-session", () => ({ getWorker: async () => null }));
vi.mock("@/lib/admin-auth", () => ({ getAdmin: async () => null }));
vi.mock("@/lib/i18n/server", () => ({ getTranslator: async () => createTranslator("zh", zh) }));
// Outside Next.js, an imported picture has no size.
vi.mock("next/image", () => ({ default: ({ alt }: { alt: string }) => <span role="img" aria-label={alt} /> }));
afterEach(cleanup);

it("leads from the worker's sign-in to the admin's, in the worker's language", async () => {
  render(<LanguageProvider language="zh" phrases={zh}>{await WorkerLoginPage()}</LanguageProvider>);
  expect(screen.getByRole("link", { name: "管理员登录" }).getAttribute("href")).toBe("/admin/login");
  expect(screen.getAllByText("工程、建筑与工业人力").length).toBeGreaterThan(0);
});

it("leads from the admin's sign-in to the worker's", async () => {
  render(await AdminLoginPage());
  expect(screen.getByRole("link", { name: "Worker sign in" }).getAttribute("href")).toBe("/worker/login");
});
