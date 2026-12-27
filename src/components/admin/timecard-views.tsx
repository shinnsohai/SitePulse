import { ViewLinks } from "@/components/admin/view-switch";

/** Everyone's month, or everyone on one day. */
export const TimecardViews = ({ current }: { current: "month" | "day" }) => (
  <ViewLinks
    views={[
      { label: "By month", href: "/admin/timecards", current: current === "month" },
      { label: "By day", href: "/admin/timecards/day", current: current === "day" },
    ]}
  />
);
