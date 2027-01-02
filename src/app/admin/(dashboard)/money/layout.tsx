import type { Metadata } from "next";
import { Section } from "@/components/admin/money-parts";
import { requireMoney } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Money" };

export default async function MoneyLayout({ children }: LayoutProps<"/admin/money">) {
  await requireMoney();
  return (
    <>
      <Section title="Money" pages={[{ label: "Dashboard", href: "/admin/money" }, { label: "Day by day", href: "/admin/money/days" }]} />
      {children}
    </>
  );
}
