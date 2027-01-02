import { redirect } from "next/navigation";

/** Was the cost report, which is now Day by day under Money. */
export default function ClaimsPage() {
  redirect("/admin/claims/monthly");
}
