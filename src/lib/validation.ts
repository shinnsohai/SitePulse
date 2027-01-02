import { z } from "zod";
import { isDate, sgDate } from "@/lib/dates";
import { NO_EXPIRY } from "@/lib/certificates";
import { MAX_CERTIFICATE_FILES } from "@/lib/photo-limits";
import { LEAVE_KINDS } from "@/lib/leave";

const text = (label: string, max: number) =>
  z.string().trim().min(1, `Enter the ${label}.`).max(max, `The ${label} is too long.`);
const code = (label: string) => text(label, 40).transform((s) => s.toUpperCase());

/** The zero of Arabic, Persian, Hindi, Bengali, Tamil, Burmese and full-width digits. */
const ZEROS = [0x660, 0x6f0, 0x966, 0x9e6, 0xbe6, 0x1040, 0xff10];
/** A phone set to Bengali may type ১২৩৪ for 1234, which nobody can see in a hidden field. */
export const plainDigits = (typed: string) =>
  typed.replace(/\p{Nd}/gu, (digit) => {
    const code = digit.codePointAt(0)!;
    const zero = ZEROS.find((z) => code >= z && code < z + 10);
    return zero === undefined ? digit : String(code - zero);
  });
/** A PIN as it was meant, without spaces. */
export const typedPin = (typed: FormDataEntryValue | null) => plainDigits(String(typed ?? "")).replace(/\s/g, "");

export const pinSchema = z
  .string()
  .transform(typedPin)
  .pipe(z.string().regex(/^\d{4,8}$/, "The PIN must be 4 to 8 digits."));

/** One digit repeated, or digits in a row such as 1234 and 9876. */
const isSimplePin = (pin: string) => /^(\d)\1+$/.test(pin) || "01234567890".includes(pin) || "09876543210".includes(pin);

/** A PIN that a worker chooses. One from an admin lasts only until the next sign-in, so it may be simple. */
export const ownPinSchema = pinSchema.refine((pin) => !isSimplePin(pin), "This PIN is too easy to guess. Choose another.");

const optional = (label: string, max = 80) =>
  z
    .string()
    .trim()
    .max(max, `The ${label} is too long.`)
    .transform((s) => s || null);
const names = z.array(z.string().trim().min(1).max(80)).max(100).transform((list) => [...new Set(list)]);

// The round trip catches days that do not exist, such as 31 February.
const isRealDate = (s: string) => isDate(s) && new Date(s).toISOString().startsWith(s);

/** Takes YYYY-MM-DD from a date input and DD/MM/YYYY from a spreadsheet. */
const toIsoDate = (typed: string) => {
  const [, d, m, y] = typed.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/) ?? [];
  return y ? `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}` : typed.trim();
};

const birthDate = z
  .string()
  .transform((s) => toIsoDate(s) || null)
  .refine(
    (s) => s === null || isRealDate(s),
    { error: "Enter the date of birth as DD/MM/YYYY.", abort: true },
  )
  .refine((s) => s === null || (s >= "1900-01-01" && s < sgDate(new Date())), "Check the date of birth.");

const isExpiryDate = <T extends z.ZodType<string | null>>(read: T) =>
  read
    .refine((s) => s === null || s === NO_EXPIRY || isRealDate(s), { error: "Enter the expiry date as DD/MM/YYYY.", abort: true })
    .refine((s) => s === null || s === NO_EXPIRY || (s >= "2000-01-01" && s < "2100-01-01"), "Check the expiry date.");
/** The last valid day of a certificate or work permit. Empty when nobody has recorded it. */
const expiryDate = isExpiryDate(z.string().transform((s) => toIsoDate(s) || null)).refine((s) => s !== NO_EXPIRY, "Enter the expiry date as DD/MM/YYYY.");

/** A certificate's date, or NO_EXPIRY. */
const certificateExpiry = isExpiryDate(
  z.string().transform((s) => (/^(none|no expiry|no expiry date)$/i.test(s.trim()) ? NO_EXPIRY : toIsoDate(s) || null)),
);

export const workerSchema = z.object({
  worker_code: code("Worker ID"),
  full_name: text("full name", 120),
  fin: z
    .string()
    .trim()
    .toUpperCase()
    .regex(/^[STFGM]\d{7}[A-Z]$/, "Enter a valid FIN or NRIC, such as G1234567X."),
  trade: z.string().trim().min(1, "Choose a trade.").max(80, "The trade is too long."),
  pin: pinSchema,
  permits: names,
  named_employer: optional("Work Permit company", 120),
  payout_company: optional("payout company", 120),
  wp_no: optional("WP No", 20),
  wp_expires_on: expiryDate,
  /** By the certificate's name. The database drops the date of one that the worker does not have. */
  permit_expiry: z
    .record(z.string().max(80), certificateExpiry)
    .transform((dates) => Object.fromEntries(Object.entries(dates).filter((e): e is [string, string] => e[1] !== null))),
  nationality: optional("nationality"),
  sites: names,
  date_of_birth: birthDate,
  passport_no: optional("passport number", 20).transform((s) => s && s.toUpperCase()),
  packages: names,
  sub_packages: z.array(z.uuid()).max(500).transform((list) => [...new Set(list)]),
});
export type WorkerInput = z.input<typeof workerSchema>;

const issueDate = z
  .string()
  .transform(toIsoDate)
  .refine(isRealDate, { error: "Enter the PPE issue date as DD/MM/YYYY.", abort: true })
  .refine((s) => s <= sgDate(new Date()), "The PPE issue date is in the future.");

/** Only the ID is certain: a row for a worker who exists holds just what changes. */
export const importRowSchema = workerSchema.partial().extend({
  worker_code: workerSchema.shape.worker_code,
  ppe: z.array(z.object({ item: z.string().max(80), sub: z.string().max(80).nullable() })).max(100).optional(),
  ppe_issued_on: issueDate.optional(),
});
export type ImportRow = z.input<typeof importRowSchema>;

export const ppeIssueSchema = z.object({
  worker_code: code("Worker ID"),
  ppe_item_id: z.uuid("Choose the PPE."),
  ppe_sub_item_id: z.union([z.literal("").transform(() => null), z.uuid("Choose the sub-category.")], "Choose the sub-category."),
  issued_on: issueDate,
});

/** PPE that a worker adds. They may not remember the date. */
export const workerPpeSchema = ppeIssueSchema.omit({ worker_code: true }).extend({
  issued_on: z
    .string()
    .transform((s) => toIsoDate(s) || null)
    .refine((s) => s === null || isRealDate(s), { error: "Enter the PPE issue date as DD/MM/YYYY.", abort: true })
    .refine((s) => s === null || s <= sgDate(new Date()), "The PPE issue date is in the future."),
});

export const correctionSchema = z.object({
  date: z.string().refine(isRealDate, "Choose the day again."),
  /** Empty when the day has no record. */
  log_id: z.union([z.literal("").transform(() => null), z.uuid("Choose the day again.")], "Choose the day again."),
  from: z.string(),
  to: z.string(),
  reason: text("reason", 300),
});
/** Also needed for a day that has no record. */
export const addedDaySchema = z.object({
  shift: z.enum(["Day", "Night"], "Choose Day or Night shift."),
  package_id: z.uuid("Choose the package."),
  sub_package_id: z.uuid("Choose the area."),
});

const certificateFields = {
  /** Which of the three the expiry is. */
  expiry: z.enum(["date", "none", "unknown"], "Choose the expiry date."),
  expires_on: z.string().optional(),
};
const withExpiry = <T extends { expiry: "date" | "none" | "unknown"; expires_on?: string }>({ expiry, expires_on, ...rest }: T, ctx: z.RefinementCtx) => {
  const date = expiryDate.safeParse(expiry === "date" ? (expires_on ?? "") : "");
  if (!date.success || (expiry === "date" && !date.data)) {
    ctx.addIssue({ code: "custom", message: date.success ? "Choose the expiry date." : date.error.issues[0].message });
    return z.NEVER;
  }
  return { ...rest, expires_on: date.data, no_expiry: expiry === "none" };
};
const certificateFiles = z.array(z.string().max(120)).max(MAX_CERTIFICATE_FILES, "There are too many files.");
export const certificateSchema = z
  .object({ permit_id: z.uuid("Choose the certificate."), files: certificateFiles, ...certificateFields })
  .transform(withExpiry);
export type CertificateInput = z.input<typeof certificateSchema>;
/** An admin may correct the date that a worker gave while accepting the certificate. */
export const certificateExpirySchema = z.object(certificateFields).transform(withExpiry);

export const damageNoteSchema = text("problem", 300);

const leaveDay = z.string().refine(isRealDate, "Choose the first and the last day.");
export const leaveSchema = z.object({
  kind: z.enum(LEAVE_KINDS, "Choose the type of leave."),
  from_date: leaveDay,
  to_date: leaveDay,
  note: optional("note", 300),
});

/** The companies that deliver notifications. This server sends to the address, so it must not go anywhere else. */
const PUSH_HOSTS = /^(fcm\.googleapis\.com|jmt17\.google\.com|([a-z0-9-]+\.)+(push\.apple\.com|push\.services\.mozilla\.com|notify\.windows\.com))$/;
export const pushSubscriptionSchema = z.object({
  endpoint: z.string().max(1000).refine((s) => {
    const url = URL.canParse(s) ? new URL(s) : null;
    return url?.protocol === "https:" && url.port === "" && PUSH_HOSTS.test(url.hostname);
  }),
  keys: z.object({ p256dh: z.string().regex(/^[\w-]{80,100}=*$/), auth: z.string().regex(/^[\w-]{16,40}=*$/) }),
});

/** What a worker writes about their own details. */
export const detailReportSchema = damageNoteSchema;

const translation = z.string().trim().max(500, "The notice is too long.").transform((s) => s || null);
export const noticeSchema = z.object({
  body: text("notice", 500),
  body_bn: translation,
  body_ta: translation,
  body_zh: translation,
  /** "all", "site:" with its name, or "package:" with its ID. */
  audience: z.string().regex(/^(all|site:.{1,80}|package:[0-9a-f-]{36})$/, "Choose who it is for."),
  ends_on: z.union([z.literal("").transform(() => null), z.string().refine(isRealDate, "Check the last day.")]),
}).transform(({ audience, ...notice }) => ({
  ...notice,
  site: audience.startsWith("site:") ? audience.slice(5) : null,
  package_id: audience.startsWith("package:") ? audience.slice(8) : null,
}));

export const companyNameSchema = text("company name", 120);

export const adminNameSchema = text("name", 120);
export const kioskSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9][A-Z0-9_-]{2,29}$/, "The Kiosk ID needs 3 to 30 letters or numbers, without spaces."),
  name: z.string().trim().min(1, "Enter a name for the kiosk.").max(80, "The name is too long."),
  packages: z.array(z.uuid()).min(1, "Choose at least one package.").max(200),
});
export const rosterPlaceSchema = z.object({
  /** Day, Night, or the id of a shift with times. */
  shift: z.union([z.enum(["Day", "Night"]), z.uuid()], "Choose the shift."),
  package_id: z.uuid("Choose the package."),
  sub_package_id: z.union([z.literal(""), z.uuid()]),
  role_id: z.union([z.literal(""), z.uuid()]),
  contact: z.string().trim().max(120, "The contact person is too long."),
  note: z.string().trim().max(300, "The note is too long."),
});
const clock = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/, "Enter the start and the finish.");
export const shiftSchema = z.object({
  code: z.string().trim().toUpperCase().regex(/^[A-Z0-9]{1,8}$/, "The code needs 1 to 8 letters or numbers, without spaces."),
  name: z.string().trim().min(1, "Enter the name.").max(80, "The name is too long."),
  kind: z.enum(["Day", "Night"], "Choose Day or Night."),
  starts: clock,
  ends: clock,
  break_minutes: z.coerce.number("Enter the break in minutes.").int("Enter the break in whole minutes.").min(0, "The break cannot be less than 0.").max(240, "The break can be up to 240 minutes."),
  is_active: z.boolean(),
});
export const patternSchema = z.object({
  name: z.string().trim().min(1, "Enter the name.").max(80, "The name is too long."),
  steps: z
    .array(z.object({ days: z.number("Enter the days of each step.").int().min(1, "Enter the days of each step.").max(92, "A step can have up to 92 days."), on: z.boolean(), shift_id: z.uuid().nullish() }))
    .min(2, "A pattern needs days on and days off.").max(20, "A pattern can have up to 20 steps."),
  is_active: z.boolean(),
});
export const applyPatternSchema = rosterPlaceSchema.omit({ shift: true, note: true }).extend({
  pattern_id: z.uuid("Choose the pattern."),
  begin: z.coerce.number().int().min(1),
  shift_id: z.union([z.literal(""), z.uuid()]),
  from: z.iso.date("Choose the first day."),
  to: z.iso.date("Choose the last day."),
  replace: z.boolean(),
});
export const rosterDaysSchema = z
  .array(z.object({
    worker: z.uuid(),
    day: z.iso.date(),
    off: z.enum(["Off", "Rest"]).optional(),
    follow: z.boolean().optional(),
    places: z
      .array(z.object({
        shift: z.enum(["Day", "Night"]), shift_id: z.uuid().optional(), package_id: z.uuid("Choose the package."), sub_package_id: z.uuid().optional(), role_id: z.uuid().optional(),
        contact: z.string().trim().max(120, "The contact person is too long.").optional(), note: z.string().trim().max(300, "The note is too long.").optional(),
      }))
      .max(4).optional(),
  }))
  .min(1).max(2000);
const precautions = z.string().trim().max(1000, "The precautions are too long.");
export const briefingSchema = z.object({
  place: z.string().trim().max(300, "The place is too long."),
  contact: z.string().trim().max(120, "The contact person is too long."),
  precautions, precautions_bn: precautions, precautions_ta: precautions, precautions_zh: precautions,
});
const dayNote = z.string().trim().max(500, "The note is too long.");
export const rosterNoteSchema = z.object({ note: dayNote, note_bn: dayNote, note_ta: dayNote, note_zh: dayNote });
export const adminPasswordSchema = z.string().min(8, "The password needs at least 8 characters.").max(72, "The password is too long.");
export const ADMIN_ROLES = ["admin", "super_admin"] as const;
export const adminSchema = z.object({
  full_name: adminNameSchema,
  email: z.string().trim().toLowerCase().pipe(z.email("Enter a valid email address.")),
  role: z.enum(ADMIN_ROLES, "Choose Admin or Super Admin."),
  /** Whose workers they see. A Super Admin always sees all. */
  companies: z.union([z.literal("all"), z.array(z.uuid()).min(1, "Choose at least one company, or All companies.").max(500)], "Choose at least one company, or All companies."),
  /** Sees and sets pay. A Super Admin always does. */
  payroll: z.boolean(),
  password: adminPasswordSchema,
});

/** A semicolon separates names in the CSV import, so a name cannot hold one. */
export const listNameSchema = text("name", 80).refine((s) => !s.includes(";"), "The name cannot contain a semicolon.");

const coordinate = (label: string, limit: number) =>
  z
    .string()
    .trim()
    .transform((s) => (s === "" ? null : Number(s)))
    .refine((n) => n === null || Math.abs(n) <= limit, `Enter a valid ${label}.`);

export const packageSchema = z
  .object({
    code: code("package code"),
    name: text("package name", 120),
    site: z.string().trim().max(80).transform((s) => s || null),
    site_lat: coordinate("latitude", 90),
    site_lng: coordinate("longitude", 180),
    geofence_radius_m: z.coerce
      .number()
      .int("Enter the radius in whole metres.")
      .min(10, "The radius must be at least 10 m.")
      .max(50_000, "The radius must be 50,000 m or less."),
  })
  .refine((p) => (p.site_lat === null) === (p.site_lng === null), "Enter both latitude and longitude, or neither.");

const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/, "Enter each time as hours and minutes.");
const calendarDay = z.string().refine((d) => /^20\d\d-/.test(d) && isRealDate(d), "Choose a date.");
const shiftTimes = { day_start: time, day_end: time, night_start: time, night_end: time };
const endsAtAnotherTime = [
  (t: Record<keyof typeof shiftTimes, string>) => t.day_start !== t.day_end && t.night_start !== t.night_end,
  "The start and the end cannot be the same.",
] as const;
/** The hours of a package, and the first day that they count for. */
export const packageTimesSchema = z
  .object({ from: calendarDay, ...shiftTimes })
  .refine(...endsAtAnotherTime);
/** Without hours, the sub-package follows its package from that day. */
export const subPackageTimesSchema = z.object({ from: calendarDay, hours: z.object(shiftTimes).refine(...endsAtAnotherTime).nullable() });
export const mealBreakSchema = z
  .object({
    from: calendarDay,
    hours: z.coerce.number("Enter the meal break in hours.").min(0, "The meal break cannot be less than 0.").max(4, "The meal break can be 4 hours at most."),
    over: z.coerce.number("Enter the hours.").min(0, "The hours cannot be less than 0.").max(24, "Enter 24 hours or less."),
  })
  .refine((m) => m.hours <= m.over, "The meal break cannot be longer than the hours it is taken from.");
/** Without workers: the rule for everyone. Without minutes: these workers follow that one. */
export const clockOutRuleSchema = z
  .object({
    workers: z.array(z.uuid()).min(1, "Tick at least one worker.").max(2000).nullable(),
    from: calendarDay,
    minutes: z.coerce.number("Enter the minutes.").int("Enter whole minutes.").min(0, "The minutes cannot be less than 0.").max(29, "Enter 29 minutes or less.").nullable(),
  })
  .refine((r) => r.workers !== null || r.minutes !== null, "Enter the minutes.");
export const holidaySchema = z.object({ day: calendarDay, name: text("name of the holiday", 80) });
/** Why an admin changes or signs something. The worker sees it. */
export const reasonSchema = z.string().trim().min(1, "Write the reason.").max(300, "The reason is too long.");
export const earlyClosingSchema = z
  .object({
    last_day: z.iso.date("Choose the last working day."),
    kind: z.enum(["Leave", "Resigned", "Other"], "Choose why."),
    note: z.string().trim().max(300, "The note is too long."),
  })
  .refine((v) => v.kind !== "Other" || v.note !== "", { message: "Write why you close this month early.", path: ["note"] });
export const monthSchema = z.string().regex(/^20\d\d-(0[1-9]|1[0-2])$/, "Choose a month.");
/** What was on the screen when someone signed. */
export const seenSchema = z.record(z.string().max(40), z.string().max(400)).refine((s) => Object.keys(s).length > 0, "Choose at least one.");

export const subPackageSchema = z.object({
  code: code("sub-package code"),
  name: text("sub-package name", 120),
});
