import { z } from "zod";

type DbError = { code?: string; message: string };

/** The message for a known error code, or one that our own database rules wrote for people. Anything else is logged, not shown. */
export function fail(error: DbError, messages: Record<string, string> = {}): { ok: false; error: string } {
  const known = error.code && (messages[error.code] ?? (error.code === "P0001" ? error.message : undefined));
  if (!known) console.error("Admin action failed", error);
  return { ok: false, error: known || "Could not save. Try again." };
}
export const invalid = (error: z.ZodError) => ({ ok: false as const, error: error.issues[0].message });
export const id = z.uuid();
export const UNKNOWN = { ok: false as const, error: "This item no longer exists. Refresh the page." };
