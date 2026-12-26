/** Workers and admins are warned from this many days before, and more strongly at 30 and 7. */
export const WARN_DAYS = 60;

/** Days from `today` to the last valid day. Below 0 means it has expired. Both are YYYY-MM-DD. */
export const daysLeft = (expiresOn: string, today: string) => Math.round((Date.parse(expiresOn) - Date.parse(today)) / 86_400_000);

/** The warning step a date has reached, or null when it is further away. */
export function expiryStep(expiresOn: string, today: string): "expired" | 7 | 30 | 60 | null {
  const days = daysLeft(expiresOn, today);
  if (days < 0) return "expired";
  return days <= 7 ? 7 : days <= 30 ? 30 : days <= WARN_DAYS ? 60 : null;
}

/** Expired, or within the last step. */
export const isUrgent = (expiresOn: string, today: string) => daysLeft(expiresOn, today) <= 7;
