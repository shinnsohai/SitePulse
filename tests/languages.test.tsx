// @vitest-environment jsdom
import { readFileSync } from "node:fs";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ClockPanel } from "@/components/worker/clock-panel";
import { PinForm } from "@/components/worker/pin-form";
import { LanguageProvider } from "@/lib/i18n/client";
import { PHRASES } from "@/lib/i18n/phrases";
import { createTranslator } from "@/lib/i18n/translator";
import { addedDaySchema, correctionSchema, damageNoteSchema, leaveSchema, ownPinSchema, workerPpeSchema } from "@/lib/validation";

const { changePin } = vi.hoisted(() => ({ changePin: vi.fn() }));
vi.mock("@/app/worker/actions", () => ({ submitClock: vi.fn(), changePin }));
vi.mock("next/navigation", () => ({ useRouter: () => ({ refresh: vi.fn() }) }));
afterEach(cleanup);

const LETTERS = { bn: /\p{Script=Bengali}/u, ta: /\p{Script=Tamil}/u, zh: /\p{Script=Han}/u };
const OTHERS = Object.keys(LETTERS) as (keyof typeof LETTERS)[];
const phrasesIn = (language: keyof typeof LETTERS) =>
  Object.fromEntries(Object.entries(PHRASES).map(([english, p]) => [english, p[language]]));
const inside = (language: keyof typeof LETTERS, node: React.ReactNode) =>
  render(<LanguageProvider language={language} phrases={phrasesIn(language)}>{node}</LanguageProvider>);
const slots = (s: string) => (s.match(/\{\w+\}/g) ?? []).sort();

describe.each(OTHERS)("phrases in %s", (language) => {
  it("keep every placeholder, and are in that language's letters", () => {
    for (const [english, p] of Object.entries(PHRASES)) {
      expect(slots(p[language]), english).toEqual(slots(english));
      const words = english.replace(/\{\w+\}/g, "").trim();
      if (/[a-z]{3}/i.test(words) && words !== "PPE") expect(p[language], english).toMatch(LETTERS[language]);
      for (const other of OTHERS) if (other !== language) expect(p[language], english).not.toMatch(LETTERS[other]);
    }
  });
});

it("has a phrase for every message a worker can be sent", () => {
  const read = (path: string) => readFileSync(path, "utf8");
  const sentences = (source: string) => source.match(/"[A-Z][^"\n]*[.?]"/g)?.map((s) => s.slice(1, -1)) ?? [];
  const messages = [
    ...sentences(read("src/app/worker/actions.ts")),
    ...["src/lib/clocking.ts", "src/app/worker/kiosk/actions.ts", "src/components/worker/kiosk-panel.tsx", "src/components/worker/kiosk-login-form.tsx", "src/components/worker/waiting.tsx", "src/components/worker/offline-screen.tsx"].flatMap((f) => sentences(read(f))),
    ...sentences(read("src/lib/geo-client.ts")),
    ...["pin-form", "enroll-face", "face-camera", "ppe-list", "correction-form", "my-attendance", "clock-panel", "my-details", "expiry-warnings", "notices", "my-leave", "clock-reminders", "my-timecard", "sign-reminder", "roster-cards", "my-payslips"].flatMap((f) =>
      sentences(read(`src/components/worker/${f}.tsx`)),
    ),
    ...["010_corrections_pin", "011_expiry_notices_details", "012_leave_reminders"].flatMap((f) =>
      [...read(`supabase/migrations/${f}.sql`).matchAll(/raise exception '([A-Z][^']*\.)'/g)].map((m) => m[1]),
    ),
    // Of the timecard's messages, those that a worker can meet. The rest are for admins.
    ...[...read("supabase/migrations/016_timecards.sql").matchAll(/raise exception '([A-Z][^']*\.)'/g)]
      .map((m) => m[1])
      .filter((m) => /before you sign|e-sign first|cannot be signed yet|already approved|is approved/.test(m)),
    ...[
      ownPinSchema.safeParse("12"),
      ownPinSchema.safeParse("1234"),
      damageNoteSchema.safeParse(""),
      damageNoteSchema.safeParse("x".repeat(301)),
      correctionSchema.safeParse({ date: "", log_id: "", from: "", to: "", reason: "" }),
      correctionSchema.safeParse({ date: "2026-01-01", log_id: "", from: "", to: "", reason: "x".repeat(301) }),
      leaveSchema.safeParse({ kind: "", from_date: "", to_date: "", note: "x".repeat(301) }),
      addedDaySchema.safeParse({ shift: "", package_id: "", sub_package_id: "" }),
      workerPpeSchema.safeParse({ ppe_item_id: "", ppe_sub_item_id: "x", issued_on: "x" }),
      workerPpeSchema.safeParse({ ppe_item_id: "", ppe_sub_item_id: "", issued_on: "2999-01-01" }),
    ].flatMap((r) => r.error?.issues.map((i) => i.message) ?? []),
  ];
  // Only admins get these.
  const forAdmins = ["Only an admin can open this.", "Only an admin can decide this.", "Another admin has already decided this. Refresh the page.", "Another admin has already closed this. Refresh the page.", "Say why, so that the worker knows."];
  expect(messages.length).toBeGreaterThan(70);
  expect([...new Set(messages)].filter((m) => !(m in PHRASES) && !forAdmins.includes(m))).toEqual([]);
});

it("writes dates in the order each language uses", () => {
  const zh = createTranslator("zh", phrasesIn("zh"));
  expect(zh.date("2026-03-05")).toBe("2026年3月5日");
  expect(zh.month("2026-12-01")).toBe("2026年12月");
  expect(zh.dateTime("2026-03-05T16:30:00Z")).toBe("2026年3月6日, 00:30");
  const en = createTranslator("en", {});
  expect(en.day("2026-12-02")).toBe("Wed 2 Dec");
  expect(en.date("2026-03-05")).toBe("5 Mar 2026");
  expect(createTranslator("bn", phrasesIn("bn")).day("2026-12-02")).toBe("বুধ 2 ডিসে");
});

it("shows the clock screen in the worker's language, but sends the same shift and leaves names as typed", () => {
  const { container } = inside("ta", (
    <ClockPanel worker={{ id: "r", name: "Ravi Kumar" }} packages={[{ id: "a", name: "Lifting", site: null, assigned: true }]} subPackages={[]} openRecord={null} alerts={[]} />
  ));
  expect(container.querySelector("[lang=ta]")).toBeTruthy();
  expect(screen.getByRole("button", { name: "கிளாக் இன்" })).toBeTruthy();
  expect(screen.getByRole("option", { name: "Lifting" })).toBeTruthy();
  expect(screen.getByRole("button", { name: "இரவு" })).toBeTruthy();
  expect(container.textContent).not.toMatch(/Clock|shift|Choose|Night/);
});

it("translates an error from the server, and shows one it does not know in English", async () => {
  inside("zh", <PinForm />);
  const submit = () => fireEvent.submit(document.querySelector("form")!);
  changePin.mockResolvedValue({ ok: false, error: "The PIN you use now is wrong." });
  submit();
  expect(await screen.findByText("现在的密码输入错误。")).toBeTruthy();
  changePin.mockResolvedValue({ ok: false, error: "Something new." });
  submit();
  expect(await screen.findByText("Something new.")).toBeTruthy();
});
