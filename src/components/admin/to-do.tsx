import { ChevronDown, type LucideIcon } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { cn } from "@/lib/utils";

/** The card on the Overview that holds one line per list. It is gone when no list has anything. */
export function ToDo({ children }: { children: React.ReactNode }) {
  return <section aria-label="To do" className="divide-y overflow-hidden rounded-xl bg-card text-sm ring-1 ring-border empty:hidden">{children}</section>;
}

type Props = {
  icon: LucideIcon;
  title: string;
  total: number;
  /** Shows the count in red. */
  alert?: boolean;
  /** A problem that must be seen while the list is closed. */
  warning?: string;
  hint?: React.ReactNode;
  /** A button for the whole list. */
  action?: React.ReactNode;
  children: React.ReactNode;
};

/** One list of things to do: its name and count, which open the list. It starts closed. */
export function ToDoList({ icon: Icon, title, total, alert, warning, hint, action, children }: Props) {
  return (
    <details className="group">
      <summary className="flex min-h-14 cursor-pointer list-none items-center gap-3 px-5 py-2 outline-none hover:bg-muted focus-visible:ring-3 focus-visible:ring-ring focus-visible:ring-inset [&::-webkit-details-marker]:hidden">
        <Icon aria-hidden className={cn("size-5 shrink-0", alert && "text-destructive")} />
        <span className="min-w-0 flex-1 text-base font-medium">
          {title}
          {warning && <span className="block text-sm font-normal text-destructive">{warning}</span>}
        </span>
        <Badge variant={alert ? "destructive" : "secondary"} className={cn("min-w-8 text-sm tabular-nums", alert && "bg-destructive text-white")}>{total}</Badge>
        <ChevronDown aria-hidden className="size-4 shrink-0 text-muted-foreground transition-transform group-open:rotate-180" />
      </summary>
      <div className="space-y-3 px-5 pt-3 pb-5">
        {(hint || action) && (
          <div className="flex flex-wrap items-center justify-between gap-3">
            <p className="min-w-0 flex-1 basis-60 text-muted-foreground">{hint}</p>
            {action}
          </div>
        )}
        {children}
      </div>
    </details>
  );
}
