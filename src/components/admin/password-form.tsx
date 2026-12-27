"use client";

import { useRef } from "react";
import { changeMyPassword } from "@/app/admin/account-actions";
import { Field } from "@/components/admin/form-dialog";
import { useAction } from "@/components/admin/use-action";
import { Button } from "@/components/ui/button";

export function PasswordForm({ onDone }: { onDone?: () => void }) {
  const { pending, run } = useAction();
  const form = useRef<HTMLFormElement>(null);
  return (
    <form
      ref={form}
      className="space-y-4"
      onSubmit={(e) => {
        e.preventDefault();
        const values = new FormData(e.currentTarget);
        run(() => changeMyPassword(values), "Password changed", () => {
          form.current?.reset();
          onDone?.();
        });
      }}
    >
      <Field label="Password you use now" name="current" type="password" required autoComplete="current-password" />
      <Field label="New password" name="password" type="password" required minLength={8} maxLength={72} autoComplete="new-password" hint="At least 8 characters" />
      <Field label="New password again" name="again" type="password" required maxLength={72} autoComplete="new-password" />
      <Button type="submit" disabled={pending}>{pending ? "Saving…" : "Change password"}</Button>
    </form>
  );
}
