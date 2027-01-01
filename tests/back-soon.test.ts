import { NextRequest } from "next/server";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { proxy } from "@/proxy";

beforeEach(() => {
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", "http://127.0.0.1:54999");
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_ANON_KEY", "anon-key");
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
});
afterEach(() => vi.unstubAllEnvs());
const ask = (path: string, init?: { method?: string; cookie?: string }) =>
  proxy(new NextRequest(`https://app.test${path}`, { method: init?.method, headers: init?.cookie ? { cookie: init.cookie } : undefined }));

it("lets everyone in while it is not set", async () => {
  vi.stubEnv("BACK_SOON", "");
  expect((await ask("/worker")).status).toBe(200);
  expect((await ask("/api/reminders", { method: "POST" })).status).toBe(200);
});

it("closes every page, every save and the reminders, in all languages", async () => {
  vi.stubEnv("BACK_SOON", "yes");
  for (const [path, method] of [["/", "GET"], ["/worker", "GET"], ["/worker/login", "POST"], ["/admin/workers", "POST"], ["/admin?open=yes", "GET"], ["/api/reminders", "POST"]]) {
    expect((await ask(path, { method })).status, path).toBe(503);
  }
  const response = await ask("/worker");
  expect(response.headers.get("cache-control")).toBe("no-store");
  const text = await response.text();
  for (const words of ["Write the time on paper", "কাগজে", "தாளில்", "写在纸上"]) expect(text).toContain(words);
});

it("lets in whoever knows the word, but never the reminders", async () => {
  vi.stubEnv("BACK_SOON", "orange-crane-7");
  expect((await ask("/worker?open=orange-crane-8")).status).toBe(503);
  const opened = await ask("/worker?open=orange-crane-7&x=1");
  expect(opened.headers.get("location")).toBe("https://app.test/worker?x=1");
  const cookie = opened.headers.get("set-cookie")!;
  expect(cookie).toMatch(/HttpOnly/i);
  expect((await ask("/worker", { cookie: cookie.split(";")[0] })).status).toBe(200);
  expect((await ask("/worker", { cookie: "sitepulse_open=wrong-word" })).status).toBe(503);
  expect((await ask("/api/reminders", { method: "POST", cookie: cookie.split(";")[0] })).status).toBe(503);
});
