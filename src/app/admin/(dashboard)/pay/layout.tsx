import type { Metadata } from "next";
import { Section } from "@/components/admin/money-parts";
import { requirePayroll } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Pay" };

export default async function PayLayout({ children }: LayoutProps<"/admin/pay">) {
  const { allCompanies } = await requirePayroll();
  return (
    <>
      <Section
        title="Pay"
        pages={[
          { label: "Monthly pay", href: "/admin/pay/month" },
          { label: "Payslips", href: "/admin/pay/payslips" },
          { label: "Workers' pay", href: "/admin/pay/workers" },
          ...(allCompanies ? [{ label: "Subcontractors", href: "/admin/pay/subcontractors" }, { label: "Subcontractor prices", href: "/admin/pay/subcontractors/prices" }] : []),
          { label: "Pay rules", href: "/admin/pay/rules", also: "/admin/pay/try" },
        ]}
      />
      {children}
    </>
  );
}
