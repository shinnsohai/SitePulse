import { ViewLinks } from "@/components/admin/view-switch";

const VIEWS = [
  { view: "day", label: "One day", href: "/admin/roster" },
  { view: "plan", label: "Two weeks", href: "/admin/roster/plan" },
  { view: "shifts", label: "Shifts and patterns", href: "/admin/roster/shifts" },
];
export const RosterViews = ({ current }: { current: "day" | "plan" | "shifts" }) => <ViewLinks views={VIEWS.map(({ view, label, href }) => ({ label, href, current: view === current }))} />;
