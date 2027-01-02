"use client";

import { usePathname } from "next/navigation";
import { ViewLinks } from "@/components/admin/view-switch";

const VIEWS = [{ label: "Cost report", href: "/admin/claims" }, { label: "Monthly claim", href: "/admin/claims/monthly" }, { label: "Claim sheets", href: "/admin/claims/rates" }];

export function ClaimViews() {
  const path = usePathname();
  return <ViewLinks views={VIEWS.map((v) => ({ ...v, current: path === v.href }))} />;
}
