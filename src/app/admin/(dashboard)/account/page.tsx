import type { Metadata } from "next";
import { AccountManager } from "@/components/admin/account-manager";
import { requireAdmin } from "@/lib/admin-auth";
import { loadSignature } from "@/lib/signatures";

export const metadata: Metadata = { title: "My account" };

export default async function AccountPage() {
  const admin = await requireAdmin();
  const signature = await loadSignature({ admin_id: admin.id });
  return <AccountManager name={admin.name} email={admin.email} isSuper={admin.isSuper} signature={signature} />;
}
