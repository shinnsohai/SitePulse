import { afterEach, describe, expect, it, vi } from "vitest";
import { WebPushError } from "web-push";
import type { DueReminder } from "@/lib/database.types";
import { leaveDays, leaveMatches, photoCutoff } from "@/lib/leave";
import { deliver } from "@/lib/reminders";
import { pushSubscriptionSchema } from "@/lib/validation";

afterEach(() => vi.restoreAllMocks());
const phone = (log_id: string, endpoint: string): DueReminder => ({
  log_id, endpoint, hours: 12, clock_in_at: "2026-12-26T00:00:00Z", p256dh: "k", auth: "a", language: "en",
});

describe("sending reminders", () => {
  it("counts a worker once, forgets phones that are gone, and keeps the rest to try again", async () => {
    const log = vi.spyOn(console, "error").mockImplementation(() => {});
    const failing: Record<string, unknown> = {
      gone: new WebPushError("gone", 410, {}, "", "gone"),
      alone: new WebPushError("gone", 404, {}, "", "alone"),
      busy: new Error("Socket timeout"),
    };
    const due = [phone("a", "ok-1"), phone("a", "ok-2"), phone("b", "gone"), phone("b", "ok-3"), phone("c", "alone"), phone("d", "busy")];
    const result = await deliver(due, async (p) => {
      if (failing[p.endpoint]) throw failing[p.endpoint];
    });
    expect(result).toEqual({ sent: 2, failed: 1, gone: ["gone", "alone"], missed: [{ log_id: "c", hours: 12 }, { log_id: "d", hours: 12 }] });
    expect(log).toHaveBeenCalledTimes(1);
  });

  it("sends only to the companies that deliver notifications", () => {
    const ok = (endpoint: string) =>
      pushSubscriptionSchema.safeParse({ endpoint, keys: { p256dh: "B".repeat(87), auth: "a".repeat(22) } }).success;
    expect(["https://fcm.googleapis.com/fcm/send/x", "https://web.push.apple.com/x", "https://updates.push.services.mozilla.com/wpush/v2/x", "https://sg2p.notify.windows.com/w/?token=x"].map(ok)).toEqual([true, true, true, true]);
    expect(["http://fcm.googleapis.com/x", "https://127.0.0.1/x", "https://fcm.googleapis.com.evil.test/x", "https://evil.test/push.apple.com", "https://fcm.googleapis.com:8080/x", "https://a@evil.test/", "x"].map(ok)).toEqual(Array(7).fill(false));
  });
});

describe("leave rules", () => {
  it("counts every calendar day, the first and last included", () => {
    expect([leaveDays({ from_date: "2026-12-31", to_date: "2026-12-31" }), leaveDays({ from_date: "2026-12-30", to_date: "2027-01-02" })]).toEqual([1, 4]);
  });

  it("keeps photos for 12 months after the last day", () => {
    expect(photoCutoff("2026-12-26")).toBe("2025-12-26");
    expect(photoCutoff("2028-02-29")).toBe("2027-02-28");
  });

  it("follows the filters by the work a person is assigned to", () => {
    const packages = [{ id: "p1", code: "LIFT", site: "East" }, { id: "p2", code: "CSA", site: "West" }];
    const none = { shifts: [], trades: [], companies: [], sites: [], packageIds: [], subPackageIds: [] };
    const person = { trade: null, named_employer: "Alpha", payout_company: "Beta", packages: ["LIFT"], sub_packages: ["s1"] };
    const match = (f: object) => leaveMatches(person, { ...none, ...f }, packages);
    expect([match({}), match({ sites: ["East"] }), match({ packageIds: ["p1"] }), match({ trades: ["No trade"] }), match({ subPackageIds: ["s1"] }), match({ companies: ["Beta"] })]).toEqual(Array(6).fill(true));
    expect([match({ shifts: ["Day"] }), match({ sites: ["West"] }), match({ packageIds: ["p2"] }), match({ trades: ["Rigger"] }), match({ sites: ["West"], packageIds: ["p1"] }), match({ companies: ["Gamma"] })]).toEqual(Array(6).fill(false));
  });
});
