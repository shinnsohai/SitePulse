"use client";

import { Clock, HardHat } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { cn } from "@/lib/utils";

export function WorkerNav() {
  const onPpe = usePathname() === "/worker/ppe";
  const link = (active: boolean) =>
    cn(
      "flex h-14 flex-1 items-center justify-center gap-2 rounded-full text-lg font-semibold",
      active ? "bg-primary text-primary-foreground" : "border border-input",
    );
  return (
    <nav aria-label="Worker" className="mx-auto flex w-full max-w-md gap-3 px-5 pb-3">
      <Link href="/worker" aria-current={onPpe ? undefined : "page"} className={link(!onPpe)}>
        <Clock aria-hidden className="size-5" /> Clock
      </Link>
      <Link href="/worker/ppe" aria-current={onPpe ? "page" : undefined} className={link(onPpe)}>
        <HardHat aria-hidden className="size-5" /> My PPE
      </Link>
    </nav>
  );
}
