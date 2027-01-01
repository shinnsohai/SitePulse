import type { Metadata } from "next";
import { PayViews } from "@/components/admin/pay-parts";
import { requirePayroll } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Pay" };

export default async function PayLayout({ children }: LayoutProps<"/admin/pay">) {
  await requirePayroll();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Pay</h1>
        <PayViews />
      </div>
      {children}
    </>
  );
}
