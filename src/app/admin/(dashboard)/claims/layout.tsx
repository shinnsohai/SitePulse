import type { Metadata } from "next";
import { Section } from "@/components/admin/money-parts";
import { requireMoney } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Claims" };

export default async function ClaimsLayout({ children }: LayoutProps<"/admin/claims">) {
  await requireMoney();
  return (
    <>
      <Section title="Claims" pages={[{ label: "Monthly claim", href: "/admin/claims/monthly" }, { label: "Claim sheets", href: "/admin/claims/rates" }]} />
      {children}
    </>
  );
}
