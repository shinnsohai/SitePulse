import Image from "next/image";
import logo from "@/assets/clarity-logo.png";
import mark from "@/assets/clarity-mark.png";
import { cn } from "@/lib/utils";

/** The product name beside the company symbol, for page headers. The symbol has a white background. */
export function Brand({ className, compact }: { className?: string; compact?: boolean }) {
  return (
    <span className={cn("inline-flex items-center gap-2.5", className)}>
      <Image src={mark} alt="" loading="eager" className="size-10 shrink-0" />
      <span className={compact ? "sr-only" : "flex flex-col leading-tight"}>
        <span className="font-heading text-xl font-semibold tracking-tight">Site Pulse</span>
        <span className="text-xs text-muted-foreground">by Clarity E&amp;C</span>
      </span>
    </span>
  );
}

/** The full company logo with the product name, for the start and sign-in pages. */
export function BrandIntro() {
  return (
    <div className="flex flex-col items-center gap-2 rounded-2xl bg-white p-4 text-center">
      <Image src={logo} alt="Clarity E&C Pte Ltd" preload className="h-auto w-36" />
      <p>
        <span className="block font-heading text-2xl font-semibold tracking-tight">Site Pulse</span>
        <span className="block text-base text-muted-foreground">by Clarity E&amp;C</span>
      </p>
    </div>
  );
}
