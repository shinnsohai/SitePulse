"use client";

import { type ReactNode, useId } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";

type Props = {
  title: string;
  description?: ReactNode;
  submitLabel: string;
  destructive?: boolean;
  pending: boolean;
  onSubmit: (values: Record<string, string>) => void;
  onClose: () => void;
  children?: ReactNode;
};

/** Mount it to open it; onClose should unmount it. */
export function FormDialog(p: Props) {
  return (
    <Dialog open onOpenChange={(open) => !open && p.onClose()}>
      <DialogContent className="max-h-[92dvh] overflow-y-auto sm:max-w-md">
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const values: Record<string, string> = {};
            for (const [key, value] of new FormData(e.currentTarget)) values[key] = String(value);
            p.onSubmit(values);
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{p.title}</DialogTitle>
            {p.description && <DialogDescription>{p.description}</DialogDescription>}
          </DialogHeader>
          {p.children}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit" disabled={p.pending} variant={p.destructive ? "destructive" : "default"}>
              {p.pending ? "Saving…" : p.submitLabel}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
}

export function Field({ label, hint, ...input }: { label: string; hint?: string } & React.ComponentProps<"input">) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input id={id} aria-describedby={hint ? `${id}-hint` : undefined} autoComplete="off" {...input} />
      {hint && <p id={`${id}-hint`} className="text-xs text-muted-foreground">{hint}</p>}
    </div>
  );
}
