"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";

/** Runs a server action, reports the outcome, and calls onDone on success. Without `success`, the action says it itself. */
export function useAction() {
  const [pending, start] = useTransition();
  const run = (action: () => Promise<ActionResult | ActionResult<string>>, success: string | null, onDone?: () => void) =>
    start(async () => {
      try {
        const result = await action();
        if (result.ok) {
          toast.success(success ?? ("data" in result ? result.data : "Saved"));
          onDone?.();
        } else toast.error(result.error);
      } catch {
        toast.error("Could not reach the server. Try again.");
      }
    });
  return { pending, run };
}
