import { Field } from "@/components/admin/form-dialog";
import type { ShiftTimes } from "@/lib/database.types";

export const USUAL_HOURS: ShiftTimes = { day_start: "08:00", day_end: "20:00", night_start: "20:00", night_end: "08:00" };
const SHIFT_TIMES = [["day_start", "Day starts"], ["day_end", "Day ends"], ["night_start", "Night starts"], ["night_end", "Night ends"]] as const;

/** As HH:MM, which is what a time field takes. The database adds seconds. */
export const shortHours = (t: ShiftTimes) => Object.fromEntries(SHIFT_TIMES.map(([key]) => [key, t[key].slice(0, 5)])) as ShiftTimes;
export const sameHours = (a: ShiftTimes | null, b: ShiftTimes | null) => a === b || (a !== null && b !== null && SHIFT_TIMES.every(([key]) => a[key] === b[key]));
export const hoursWords = (t: ShiftTimes) => {
  const { day_start, day_end, night_start, night_end } = shortHours(t);
  return `Day shift ${day_start} to ${day_end}, night shift ${night_start} to ${night_end}`;
};

export function HoursFields({ hours, onChange }: { hours: ShiftTimes; onChange: (hours: ShiftTimes) => void }) {
  return (
    <div className="grid grid-cols-2 gap-4 sm:grid-cols-4">
      {SHIFT_TIMES.map(([key, label]) => (
        <Field key={key} label={label} type="time" required value={hours[key]} onChange={(e) => onChange({ ...hours, [key]: e.target.value })} />
      ))}
    </div>
  );
}

/** Asked once the hours of something that already has days are changed. */
export function HoursFrom({ today }: { today: string }) {
  return (
    <Field
      label="Count the new hours from" name="hours_from" type="date" required min="2000-01-02" defaultValue={today}
      hint="Days before this keep the hours they had. Signed days that change are asked again. Approved months stay."
    />
  );
}
