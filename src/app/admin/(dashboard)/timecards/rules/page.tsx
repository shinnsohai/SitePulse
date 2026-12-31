import { redirect } from "next/navigation";

/** Where the rules were before they had a page of their own. */
export default function OldRulesPage() {
  redirect("/admin/rules");
}
