"use client";

import { LoaderCircle } from "lucide-react";
import { useActionState, useState } from "react";
import { loginWorker } from "@/app/worker/actions";

export function WorkerLoginForm() {
  const [error, action, pending] = useActionState(loginWorker, null);
  // Controlled, so a wrong PIN does not make the worker retype their ID.
  const [code, setCode] = useState("");
  return (
    <form action={action} className="space-y-5">
      <label className="block">
        <span className="field-label">Worker ID</span>
        <input
          name="code"
          value={code}
          onChange={(e) => setCode(e.target.value)}
          required
          autoComplete="username"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          maxLength={40}
          className="input-big uppercase"
        />
      </label>
      <label className="block">
        <span className="field-label">PIN</span>
        <input
          name="pin"
          type="password"
          required
          inputMode="numeric"
          autoComplete="current-password"
          maxLength={8}
          className="input-big tracking-[0.4em]"
        />
      </label>
      {error && <p role="alert" className="notice-bad">{error}</p>}
      <button type="submit" disabled={pending} className="btn-big h-20 w-full bg-primary text-2xl text-primary-foreground">
        {pending && <LoaderCircle aria-hidden className="animate-spin" />} Sign in
      </button>
      <p className="text-center text-base text-muted-foreground">No ID or forgot your PIN? Ask your supervisor.</p>
    </form>
  );
}
