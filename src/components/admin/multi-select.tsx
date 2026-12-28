"use client";

import { Popover } from "@base-ui/react/popover";
import { ChevronDown } from "lucide-react";
import { useId } from "react";
import { cn } from "@/lib/utils";

type Props = {
  label: string;
  /** Shown when nothing is ticked, which means no limit. */
  all: string;
  options: { value: string; label: string }[];
  value: string[];
  onChange: (value: string[]) => void;
  disabled?: boolean;
  className?: string;
};

/** For a filter beside a search box, with its label above. */
export const SHORT = "w-40 space-y-1.5 text-sm font-medium";

/** An option whose value is what people read. */
export const named = (name: string) => ({ value: name, label: name });

/** A dropdown of tick boxes. It stays open, so several can be ticked in one go. */
export function MultiSelect({ label, all, options, value, onChange, disabled, className }: Props) {
  const id = useId();
  const summary =
    value.length === 0
      ? all
      : value.length === 1
        ? (options.find((o) => o.value === value[0])?.label ?? "1 chosen")
        : `${value.length} chosen`;
  return (
    <div className={className}>
      <span id={`${id}-label`} className="block">{label}</span>
      {/* The open list adds invisible elements beside its button; the div keeps them from moving it. */}
      <div className="min-w-0 flex-1">
        <Popover.Root>
          <Popover.Trigger
            id={`${id}-button`}
            aria-labelledby={`${id}-label ${id}-button`}
            disabled={disabled}
            className={cn(
              "flex h-10 w-full items-center justify-between gap-2 rounded-lg border border-input bg-card px-3 text-left text-sm font-normal outline-none focus-visible:ring-3 focus-visible:ring-ring disabled:opacity-50",
              value.length > 0 && "border-foreground font-medium",
            )}
          >
            <span className="truncate">{summary}</span>
            <ChevronDown aria-hidden className="size-4 shrink-0" />
          </Popover.Trigger>
          <Popover.Portal>
            <Popover.Positioner sideOffset={4} align="start" className="z-50">
              <Popover.Popup
                aria-label={label}
                className="t-dropdown max-h-80 max-w-[calc(100vw-2rem)] min-w-(--anchor-width) overflow-y-auto rounded-xl border bg-popover p-2 text-sm text-popover-foreground shadow-md outline-none"
              >
                {options.length === 0 && <p className="p-2 text-muted-foreground">Nothing to choose yet.</p>}
                {options.map((o) => (
                  <label key={o.value} className="flex min-h-10 cursor-pointer items-center gap-2.5 rounded-lg px-2 hover:bg-muted">
                    <input
                      type="checkbox"
                      className="size-4 shrink-0 accent-primary"
                      checked={value.includes(o.value)}
                      onChange={(e) =>
                        onChange(e.target.checked ? [...value, o.value] : value.filter((v) => v !== o.value))
                      }
                    />
                    {o.label}
                  </label>
                ))}
                {value.length > 0 && (
                  <button
                    type="button"
                    className="mt-1 min-h-10 w-full rounded-lg border-t px-2 text-left font-medium hover:bg-muted"
                    onClick={() => onChange([])}
                  >
                    Clear
                  </button>
                )}
              </Popover.Popup>
            </Popover.Positioner>
          </Popover.Portal>
        </Popover.Root>
      </div>
    </div>
  );
}
