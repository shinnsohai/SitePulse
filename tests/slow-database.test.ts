import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, beforeEach, expect, it, vi } from "vitest";

vi.mock("server-only", () => ({}));
vi.mock("next/headers", () => ({
  cookies: async () => ({ get: () => undefined, set: () => {}, delete: () => {} }),
  headers: async () => new Headers(),
}));
vi.mock("next/navigation", () => ({
  redirect: (to: string) => {
    throw new Error(`Went to ${to}`);
  },
}));
vi.mock("next/cache", () => ({ revalidatePath: () => {}, updateTag: () => {}, unstable_cache: (load: unknown) => load }));

import { hash } from "bcryptjs";
import { loginWorker } from "@/app/worker/actions";
import { createServiceClient } from "@/lib/supabase/service";

const WORKER = "00000000-0000-4000-8000-000000000001";
let server: Server;
let asked: string[] = [];
/** What the database answers. Anything else is left waiting for ever. */
let answers: Record<string, unknown> = {};

beforeAll(async () => {
  server = createServer((request, response) => {
    const name = new URL(request.url!, "http://x").pathname.split("/").pop()!;
    asked.push(`${request.method} ${name}`);
    if (name in answers) response.setHeader("content-type", "application/json").end(JSON.stringify(answers[name]));
  });
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  vi.stubEnv("NEXT_PUBLIC_SUPABASE_URL", `http://127.0.0.1:${(server.address() as AddressInfo).port}`);
  vi.stubEnv("SUPABASE_SERVICE_ROLE_KEY", "service-key");
  vi.stubEnv("DATABASE_WAIT_MS", "300");
});
afterAll(() => {
  vi.unstubAllEnvs();
  server.closeAllConnections();
  server.close();
});
beforeEach(() => {
  asked = [];
  answers = {};
  vi.spyOn(console, "error").mockImplementation(() => {});
});

const signIn = () => {
  const form = new FormData();
  form.set("code", "G1234567X");
  form.set("pin", "4821");
  return loginWorker(null, form);
};

it("tells the worker when the database does not answer", async () => {
  expect(await signIn()).toBe("Sign-in is not available right now. Try again.");
  // Once: every try counts towards the lock.
  expect(asked).toEqual(["POST claim_login_attempt"]);
});

it("lets the worker in when only the rest is slow", async () => {
  answers = { claim_login_attempt: [{ worker_id: WORKER, pass_hash: await hash("4821", 4), is_locked: false }] };
  await expect(signIn()).rejects.toThrow("Went to /worker");
});

it("gives up on a page once, instead of asking a slow database again", async () => {
  const { data, error } = await createServiceClient().from("workers").select("id");
  expect(data).toBeNull();
  expect(error?.message).toMatch(/did not answer/);
  expect(asked).toEqual(["GET workers"]);
});

it("never gives up on saving, which may still go through", async () => {
  const saving = createServiceClient().from("attendance_logs").insert({} as never).then(() => "gave up");
  const later = new Promise((done) => setTimeout(() => done("still waiting"), 900));
  expect(await Promise.race([saving, later])).toBe("still waiting");
});
