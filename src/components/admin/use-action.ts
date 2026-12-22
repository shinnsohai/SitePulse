"use client";

import { useTransition } from "react";
import { toast } from "sonner";
import type { ActionResult } from "@/lib/action-result";

/** Runs a server action, reports the outcome, and calls onDone on success. */
export function useAction() {
  const [pending, start] = useTransition();
  const run = (action: () => Promise<ActionResult>, success: string, onDone?: () => void) =>
    start(async () => {
      try {
        const result = await action();
        if (result.ok) {
          toast.success(success);
          onDone?.();
        } else toast.error(result.error);
      } catch {
        toast.error("Could not reach the server. Try again.");
      }
    });
  return { pending, run };
}
