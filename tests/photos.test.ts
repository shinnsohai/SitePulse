import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { signPhotos } from "@/lib/photos";

vi.mock("server-only", () => ({}));
beforeEach(() => void vi.useFakeTimers());
afterEach(() => void vi.useRealTimers());

it("gives the same link for a photo until it nears its end, so the browser can reuse the photo", async () => {
  let made = 0;
  const createSignedUrls = vi.fn(async (paths: string[]) => ({
    data: paths.map((path) => ({ path, signedUrl: `https://x.test/${path}?t=${++made}`, error: null })),
    error: null,
  }));
  const supabase = { storage: { from: () => ({ createSignedUrls }) } } as never;

  const first = await signPhotos(supabase, "faces", ["a.jpg", "b.jpg", null]);
  vi.advanceTimersByTime(30 * 60_000);
  expect(await signPhotos(supabase, "faces", ["a.jpg", "b.jpg"])).toEqual(first);
  expect(createSignedUrls).toHaveBeenCalledTimes(1);

  expect((await signPhotos(supabase, "ppe", ["a.jpg"]))["a.jpg"]).not.toBe(first["a.jpg"]);
  vi.advanceTimersByTime(20 * 60_000);
  expect((await signPhotos(supabase, "faces", ["a.jpg"]))["a.jpg"]).not.toBe(first["a.jpg"]);
});
