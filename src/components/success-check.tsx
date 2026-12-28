import { CircleCheck } from "lucide-react";
import { cn } from "@/lib/utils";

/** The tick for something that has just worked. It draws itself. */
export const SuccessCheck = ({ className }: { className?: string }) => (
  <span aria-hidden className={cn("t-success-check shrink-0", className)}>
    <CircleCheck className="block size-full" />
  </span>
);
