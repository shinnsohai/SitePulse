import type { Metadata } from "next";
import { ClaimViews } from "@/components/admin/claim-views";
import { requirePayroll } from "@/lib/admin-auth";

export const metadata: Metadata = { title: "Claims" };

export default async function ClaimsLayout({ children }: LayoutProps<"/admin/claims">) {
  await requirePayroll();
  return (
    <>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h1 className="font-heading text-3xl font-semibold">Claims</h1>
        <ClaimViews />
      </div>
      {children}
    </>
  );
}
