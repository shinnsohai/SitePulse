"use client";

import { useActionState, useState } from "react";
import { loginAdmin } from "@/app/admin/actions";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { cn } from "@/lib/utils";

export function AdminLoginForm() {
  const [error, action, pending] = useActionState(loginAdmin, null);
  const [email, setEmail] = useState("");
  return (
    <form action={action} className="space-y-4">
      <div className="space-y-2">
        <Label htmlFor="email">Email</Label>
        <Input
          id="email"
          name="email"
          type="email"
          required
          className="h-11"
          autoComplete="username"
          value={email}
          onChange={(e) => setEmail(e.target.value)}
        />
      </div>
      <div className="space-y-2">
        <Label htmlFor="password">Password</Label>
        <Input id="password" name="password" type="password" required className="h-11" autoComplete="current-password" />
      </div>
      {error && <p role="alert" className={cn("t-shake text-sm font-medium text-destructive", pending && "is-trying")}>{error}</p>}
      <Button type="submit" disabled={pending} className="h-11 w-full bg-brand-navy text-white hover:bg-brand-navy/90">
        {pending ? "Signing in…" : "Sign in"}
      </Button>
    </form>
  );
}
