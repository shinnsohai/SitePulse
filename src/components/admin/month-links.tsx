import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { buttonVariants } from "@/components/ui/button";
import { addDays } from "@/lib/dates";
import { monthDays } from "@/lib/month-grid";
import { cn } from "@/lib/utils";

const nameOf = (date: string) => new Intl.DateTimeFormat("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));

/** The month on show, with the ones before and after it. */
export function MonthLinks({ month, path, query = "" }: { month: string; path: string; /** Kept in the address, such as "view=calendar". */ query?: string }) {
  const days = monthDays(month);
  const [before, after] = [addDays(days[0], -1), addDays(days[days.length - 1], 1)];
  const link = (date: string, Icon: typeof ChevronLeft) => (
    <Link href={`${path}?month=${date.slice(0, 7)}${query && `&${query}`}`} aria-label={nameOf(date)} className={cn(buttonVariants({ variant: "outline", size: "icon" }))}>
      <Icon aria-hidden />
    </Link>
  );
  return (
    <div className="flex items-center gap-2">
      {link(before, ChevronLeft)}
      <p className="min-w-36 text-center font-semibold" aria-live="polite">{nameOf(days[0])}</p>
      {link(after, ChevronRight)}
    </div>
  );
}
