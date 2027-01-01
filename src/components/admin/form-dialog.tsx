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
import { cn } from "@/lib/utils";

type Props = {
  title: string;
  description?: ReactNode;
  submitLabel: string;
  destructive?: boolean;
  /** Room for two columns of fields, or for four. */
  wide?: boolean | "extra";
  pending: boolean;
  /** What the button says while pending. */
  pendingLabel?: string;
  /** Not ready to submit yet, for example while photos load. */
  disabled?: boolean;
  /** `form` is for fields that can hold several values. */
  onSubmit: (values: Record<string, string>, form: FormData) => void;
  onClose: () => void;
  children?: ReactNode;
};

/** Mount it to open it; onClose should unmount it. */
export function FormDialog(p: Props) {
  return (
    <Dialog open onOpenChange={(open) => !open && p.onClose()}>
      <DialogContent className={cn("max-h-[92dvh] overflow-y-auto", p.wide === "extra" ? "sm:max-w-4xl" : p.wide ? "sm:max-w-2xl" : "sm:max-w-md")}>
        <form
          className="grid gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            const values: Record<string, string> = {};
            const form = new FormData(e.currentTarget);
            for (const [key, value] of form) values[key] = String(value);
            p.onSubmit(values, form);
          }}
        >
          <DialogHeader>
            <DialogTitle className="text-xl font-semibold">{p.title}</DialogTitle>
            {p.description && <DialogDescription>{p.description}</DialogDescription>}
          </DialogHeader>
          {p.children}
          <DialogFooter>
            <DialogClose render={<Button type="button" variant="outline" />}>Cancel</DialogClose>
            <Button type="submit" disabled={p.pending || p.disabled} variant={p.destructive ? "destructive" : "default"}>
              {p.pending ? (p.pendingLabel ?? "Saving…") : p.submitLabel}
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

export function TextArea({ label, ...props }: { label: string } & React.ComponentProps<"textarea">) {
  const id = useId();
  return (
    <div className="space-y-1.5">
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        rows={3}
        maxLength={500}
        className="w-full rounded-lg border border-input bg-card px-2.5 py-2 text-sm outline-none focus-visible:border-ring focus-visible:ring-3 focus-visible:ring-ring/50"
        {...props}
      />
    </div>
  );
}
