import type { ClockScope } from "@/lib/work-scope";
import type { Shift } from "@/lib/database.types";
import type { WorkerRoster } from "@/lib/roster";

export type OpenRecord = { shift: Shift; packageName: string; subPackageName: string; clockInAt: string };

/** What a phone keeps to work without internet. The ticket lets it send its clockings later, and nothing else. */
export type WorkerCopy = ClockScope & { ticket: string; id: string; name: string; code: string; hasFace: boolean; openRecord: OpenRecord | null; /** Not in a copy from before there was a roster. */ roster?: WorkerRoster };
export type KioskCopy = ClockScope & {
  ticket: string;
  name: string;
  people: { id: string; code: string; name: string; hasFace: boolean; openRecord: OpenRecord | null }[];
};
/** `now` is the server's clock. */
export type OfflineCopy = { now: number; worker: WorkerCopy | null; kiosk: KioskCopy | null };

/** What the server says about a clocking that was sent later. "held" is kept for an admin to decide. */
export type LateAnswer = { state: "saved" | "held" | "refused" };
