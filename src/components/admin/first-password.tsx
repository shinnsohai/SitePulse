"use client";

import { logoutAdmin } from "@/app/admin/actions";
import { PasswordForm } from "@/components/admin/password-form";

/** For an admin who still uses the password that a Super Admin gave them. */
export function FirstPassword() {
  return (
    <>
      {/* A full page load, since the browser remembers that every page led back here. */}
      <PasswordForm onDone={() => window.location.replace("/admin")} />
      <form action={logoutAdmin}>
        <button type="submit" className="min-h-10 text-sm underline underline-offset-4">Sign out</button>
      </form>
    </>
  );
}
