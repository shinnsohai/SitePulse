// Written by hand to match supabase/migrations. Keep both in step. Generated
// types would lose the narrow unions below, so do not overwrite this file.
export type Shift = "Day" | "Night";
export type AttendanceStatus = "Clocked In" | "Completed" | "Flagged";

export type Worker = {
  id: string;
  worker_code: string;
  full_name: string;
  pass_hash: string;
  trade: string | null;
  fin: string | null;
  /**
   * Names of the certificates they hold now, from the permits list. The database
   * keeps this and permit_expiry in step with the certificates table, both ways.
   */
  permits: string[];
  /** The Work Permit company, a name from the companies list. */
  named_employer: string | null;
  /** The company that pays them, whose logo is on their timecard. */
  payout_company: string | null;
  wp_no: string | null;
  /** The last valid day of the work permit. */
  wp_expires_on: string | null;
  /** The last valid day of each certificate by name, or "none" if it has no expiry. One left out has no date recorded. */
  permit_expiry: Record<string, string>;
  nationality: string | null;
  date_of_birth: string | null;
  passport_no: string | null;
  /** Names from the sites list. */
  sites: string[];
  /** Codes of the packages the worker is assigned to. */
  packages: string[];
  /** IDs of sub-packages inside those packages. */
  sub_packages: string[];
  is_active: boolean;
  /** Their last day of work, set by payroll. */
  last_day: string | null;
  face_descriptor: number[] | null;
  face_reference_url: string | null;
  enrolled_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  /** They still use a PIN that an admin set. */
  must_change_pin: boolean;
  /** When the worker last chose their own PIN. */
  pin_changed_at: string | null;
  created_at: string;
};

/** An entry in a list that admins keep, such as a trade or a site. */
export type ListItem = {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
};

/** Employs or pays workers. */
export type Company = ListItem & {
  /** Path in the company-logos bucket. */
  logo: string | null;
  /** Its workers are paid by the company itself, for a price in sub_lines. */
  is_subcontractor: boolean;
  /** The name for payslips. Empty: the same name. */
  legal_name: string | null;
};

/** One drawing of an e-sign. The newest is the one in use. */
export type Signature = {
  id: string;
  worker_id: string | null;
  admin_id: string | null;
  owner_name: string;
  file: string;
  created_at: string;
};

export type Package = {
  id: string;
  code: string;
  name: string;
  /** A name from the sites list. Empty until an admin picks one. */
  site: string | null;
  site_lat: number | null;
  site_lng: number | null;
  geofence_radius_m: number;
  is_active: boolean;
  created_at: string;
};

export type SubPackage = {
  id: string;
  package_id: string;
  code: string;
  name: string;
  is_active: boolean;
  created_at: string;
};

export type AttendanceLog = {
  id: string;
  /** Made on the phone for each clocking, so that one sent twice counts once. */
  clock_in_key: string | null;
  clock_out_key: string | null;
  worker_id: string;
  /** The worker's trade at clock-in. */
  trade: string | null;
  attendance_date: string;
  shift: Shift;
  package_id: string;
  sub_package_id: string;
  /** The worker has packages, and this is not one of them. */
  package_unassigned: boolean;
  clock_in_at: string;
  /** Empty for a day that an admin added from a worker's request. */
  clock_in_lat: number | null;
  clock_in_lng: number | null;
  /** Radius in metres that the phone gave for its own position. */
  clock_in_accuracy_m: number | null;
  /** GPS could not tell inside from outside. Then "within fence" is true, so it is not counted as outside. */
  clock_in_location_uncertain: boolean;
  clock_in_distance_m: number | null;
  clock_in_within_fence: boolean;
  clock_in_photo_url: string | null;
  /** The enrolled face this clock-in was compared with. */
  clock_in_reference_url: string | null;
  clock_in_face_match_score: number | null;
  clock_out_at: string | null;
  clock_out_lat: number | null;
  clock_out_lng: number | null;
  clock_out_accuracy_m: number | null;
  clock_out_location_uncertain: boolean;
  clock_out_distance_m: number | null;
  clock_out_within_fence: boolean | null;
  clock_out_photo_url: string | null;
  clock_out_reference_url: string | null;
  clock_out_face_match_score: number | null;
  total_hours: number | null;
  status: AttendanceStatus;
  flag_reason: string | null;
  missed_clock_out: boolean;
  /** The work done, when there is a roster. Empty without one, and until an admin confirms it for someone who worked elsewhere. */
  role: string | null;
  /** What the worker was told, when they clocked in somewhere else. */
  rostered: RosterPlace[] | null;
  role_confirmed_at: string | null;
  role_confirmed_by_name: string | null;
  /** When an admin last approved other times than the clocked ones. */
  corrected_at: string | null;
  created_at: string;
};

/** A worker's request to change a record's times, or to add a day with no record. */
export type Correction = {
  id: string;
  worker_id: string;
  /** Empty for a day with no record, until an admin approves it. */
  log_id: string | null;
  adds_day: boolean;
  attendance_date: string;
  shift: Shift;
  package_id: string;
  sub_package_id: string;
  asked_in_at: string;
  asked_out_at: string;
  reason: string;
  original_in_at: string | null;
  original_out_at: string | null;
  original_flag_reason: string | null;
  status: "Pending" | "Approved" | "Rejected";
  final_in_at: string | null;
  final_out_at: string | null;
  decided_at: string | null;
  decided_by: string | null;
  decided_by_name: string | null;
  decision_note: string | null;
  /** An admin put the times right without being asked. */
  by_admin: boolean;
  created_at: string;
};
export type CorrectionRow = Correction & {
  worker_code: string;
  worker_name: string;
  package_name: string;
  sub_package_name: string;
};

/** One copy of a certificate that a worker holds, held before, or sent to be checked. */
export type Certificate = {
  id: string;
  worker_id: string;
  /** Its name, in the permits list. */
  permit_id: string;
  /** The last valid day. Empty and not "no expiry" means not recorded. */
  expires_on: string | null;
  no_expiry: boolean;
  /** Object paths inside the private certificates bucket: photos and PDFs. */
  files: string[];
  status: "Waiting" | "Accepted" | "Rejected";
  sent_by_worker: boolean;
  added_by_name: string | null;
  decided_at: string | null;
  decided_by_name: string | null;
  decision_note: string | null;
  /** When a newer copy replaced it or an admin removed it. */
  ended_at: string | null;
  created_at: string;
};
/** The two companies of a worker, for the company filters. */
export type WorkerCompanies = Pick<Worker, "named_employer" | "payout_company">;

export type CertificateRow = Certificate & WorkerCompanies & {
  certificate: string;
  worker_code: string;
  worker_name: string;
  trade: string | null;
  worker_is_active: boolean;
};

/** A new face that a worker sent. The old one works until an admin accepts it. */
export type FaceChange = {
  id: string;
  worker_id: string;
  /** Only while it waits. Signed-in people cannot read it. */
  descriptor: number[] | null;
  /** Object path inside the private face-captures bucket. */
  photo: string;
  /** The photo it replaced. */
  old_photo: string | null;
  /** How far it is from the old face. Lower is closer. */
  match_score: number | null;
  status: "Waiting" | "Accepted" | "Rejected";
  decided_at: string | null;
  decided_by_name: string | null;
  decision_note: string | null;
  created_at: string;
};
export type FaceChangeRow = Pick<FaceChange, "id" | "worker_id" | "photo" | "match_score" | "status" | "created_at"> & {
  worker_code: string;
  worker_name: string;
  current_photo: string | null;
};

/** One recorded expiry date of an active worker. */
export type DocumentExpiry = {
  worker_id: string;
  worker_code: string;
  worker_name: string;
  /** Empty for the work permit. */
  permit: string | null;
  expires_on: string;
};

/** A message from an admin to a site, a package or everyone. */
export type Notice = {
  id: string;
  body: string;
  body_bn: string | null;
  body_ta: string | null;
  body_zh: string | null;
  site: string | null;
  package_id: string | null;
  /** The last day it is shown. */
  ends_on: string | null;
  /** When an admin took it down. */
  ended_at: string | null;
  photos: string[];
  /** When its words or photos last changed. Everyone is asked to read it again. */
  edited_at: string | null;
  edited_by_name: string | null;
  created_by: string | null;
  created_by_name: string | null;
  created_at: string;
};
export type NoticeRow = Notice & {
  /** Whose workers get it. Empty when it is for all companies. */
  companies: string[] | null;
  package_name: string | null;
  package_site: string | null;
  is_shown: boolean;
  audience_count: number;
  read_count: number;
};
/** One worker that a notice is for, or who has read it. */
export type NoticeReader = {
  notice_id: string;
  worker_id: string;
  worker_code: string;
  worker_name: string;
  read_at: string | null;
};

/** A worker's report that something in their details is wrong. */
export type DetailReport = {
  id: string;
  worker_id: string;
  note: string;
  created_at: string;
  resolved_at: string | null;
  resolved_by: string | null;
  resolved_by_name: string | null;
  reply: string | null;
};
export type DetailReportRow = DetailReport & { worker_code: string; worker_name: string };

/** A worker's request to be away, for whole days. */
/** "Leave" is only on requests from before annual and urgent leave were told apart. */
export type LeaveKind = "Annual leave" | "Urgent leave" | "MC" | "Hospital leave" | "Leave" | "Other";
export type LeaveRequest = {
  id: string;
  worker_id: string;
  kind: LeaveKind;
  from_date: string;
  to_date: string;
  note: string | null;
  /** Inside the private leave-photos bucket. */
  photo_path: string | null;
  /** Photos are deleted 12 months after the last day. */
  photo_deleted_at: string | null;
  /** Cancelled: an admin approved it first, and took that back later. */
  status: "Pending" | "Approved" | "Rejected" | "Cancelled";
  decided_at: string | null;
  decided_by: string | null;
  decided_by_name: string | null;
  decision_note: string | null;
  /** How many of the last days are not paid. Rest days and public holidays inside the leave are not counted. */
  unpaid_days: number;
  created_at: string;
};
export type LeaveRow = LeaveRequest & WorkerCompanies & Pick<Worker, "worker_code" | "trade" | "packages" | "sub_packages"> & { worker_name: string };

/** One opening of a leave photo. */
export type LeavePhotoView = {
  id: number;
  leave_id: string;
  viewed_at: string;
  viewed_by: string | null;
  viewer_name: string | null;
  by_worker: boolean;
};

/** Someone who clocked in more than 12 hours ago and has not clocked out. */
export type StillClockedIn = {
  log_id: string;
  worker_id: string;
  worker_code: string;
  worker_name: string;
  attendance_date: string;
  clock_in_at: string;
  package_name: string;
  sub_package_name: string;
  /** When a reminder last reached their phone. */
  reminded_at: string | null;
};

/** One phone to send one reminder to. */
export type DueReminder = {
  log_id: string;
  hours: 12 | 14;
  clock_in_at: string;
  endpoint: string;
  p256dh: string;
  auth: string;
  language: string;
};

/** The phone or computer used for one clock-in or clock-out. Deleted after 12 months. */
export type ClockDevice = {
  log_id: string;
  side: "in" | "out";
  /** A random ID kept in the browser. */
  device_id: string;
  device_type: string;
  browser: string;
  screen: string | null;
  ip: string | null;
  /** The worker had clocked before, but never from this device. */
  is_new: boolean;
  /** The name of the kiosk it was made on, if any. */
  kiosk: string | null;
  /** When the phone sent it, for a clocking made without internet. */
  received_at: string | null;
  created_at: string;
};

/** A clocking made without internet that does not fit the worker's records, for an admin to look at. */
export type HeldClocking = {
  id: string;
  key: string;
  worker_id: string;
  side: "in" | "out";
  at: string;
  received_at: string;
  reason: string;
  shift: Shift | null;
  package_name: string | null;
  sub_package_name: string | null;
  lat: number | null;
  lng: number | null;
  photo_url: string | null;
  kiosk: string | null;
  done_at: string | null;
  done_by_name: string | null;
};
export type HeldClockingRow = HeldClocking & { worker_code: string; worker_name: string };

/** A shared phone for clocking, which signs in with its own ID and password. */
export type Kiosk = {
  id: string;
  /** The Kiosk ID that is typed to sign in. */
  code: string;
  name: string;
  pass_hash: string;
  is_active: boolean;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
};
/** A phone that is signed in to a kiosk now. */
export type KioskPhone = { device_id: string; kiosk_id: string; session_id: string; label: string; signed_in_at: string; last_used_at: string };

type DeviceAlert = {
  id: string;
  /** new: a phone the worker had not used. shared: one that another worker used in the last 30 days. */
  kind: "new" | "shared";
  worker_id: string;
  other_worker_id: string | null;
  device_id: string;
  label: string;
  at: string;
  seen_at: string | null;
};

export type DeviceAlertRow = DeviceAlert & {
  worker_code: string;
  worker_name: string;
  other_worker_code: string | null;
  other_worker_name: string | null;
};

/** Where a package's geofence is now. */
type Fence = Pick<Package, "site" | "site_lat" | "site_lng" | "geofence_radius_m">;

export type PpeSubItem = ListItem & { ppe_item_id: string };

/** One clock-in or clock-out made outside the geofence. */
export type LocationAlert = Fence & {
  log_id: string;
  side: "in" | "out";
  worker_id: string;
  package_id: string;
  sub_package_id: string;
  attendance_date: string;
  at: string;
  lat: number;
  lng: number;
  accuracy_m: number | null;
  distance_m: number | null;
  /** When an admin marked it seen. */
  seen_at: string | null;
  worker_code: string;
  worker_name: string;
  package_name: string;
  sub_package_name: string;
};

export type PpeStatus = "In use" | "Damaged" | "Returned";

export type PpeIssue = {
  id: string;
  worker_id: string;
  ppe_item_id: string;
  ppe_sub_item_id: string | null;
  issued_on: string | null;
  /** Object paths inside the private ppe-photos bucket. */
  photos: string[];
  status: PpeStatus;
  damage_note: string | null;
  damage_photos: string[];
  damage_reported_at: string | null;
  returned_at: string | null;
  /** The worker registered it, so no admin issued it here. */
  added_by_worker: boolean;
  created_at: string;
};

export type PpeReportRow = PpeIssue & WorkerCompanies & {
  worker_code: string;
  worker_name: string;
  trade: string | null;
  worker_is_active: boolean;
  item_name: string;
  sub_item_name: string | null;
};

export type AttendanceReportRow = AttendanceLog & Fence & WorkerCompanies & {
  worker_code: string;
  worker_name: string;
  package_code: string;
  package_name: string;
  sub_package_code: string;
  sub_package_name: string;
  clock_in_device: ClockDevice | null;
  clock_out_device: ClockDevice | null;
  /** The latest approved correction. */
  correction: Correction | null;
  /** The latest change by an admin. */
  last_change: Pick<AttendanceChange, "kind" | "asked" | "admin_name" | "at" | "reason" | "before"> | null;
};

/** What a record said at one moment. */
export type Clocked = {
  day: string; shift: Shift; package: string; sub_package: string; clock_in: string | null; clock_out: string | null; hours: number | null; flag: string | null;
};
/** One change of a clocking by an admin. */
export type AttendanceChange = {
  id: string;
  at: string;
  admin_id: string | null;
  admin_name: string;
  kind: "Added" | "Changed" | "Deleted" | "Brought back";
  /** The worker had asked for it. */
  asked: boolean;
  worker_id: string;
  log_id: string;
  day: string;
  /** The day it was on, when it was moved to another day. */
  old_day: string | null;
  before: Clocked | null;
  after: Clocked | null;
  reason: string | null;
  /** When a deleted record was brought back. */
  undone_at: string | null;
};
export type AttendanceChangeRow = AttendanceChange & WorkerCompanies & {
  worker_code: string;
  worker_name: string;
  trade: string | null;
  /** The photos of a deleted record. */
  photo_in: string | null;
  photo_out: string | null;
};

export type ShiftTimes = { day_start: string; day_end: string; night_start: string; night_end: string };
/** The hours of a package from a day on, as HH:MM:SS. */
export type PackageTimes = ShiftTimes & { package_id: string; from_date: string };
/** The own hours of a sub-package from a day on. All empty: it follows its package again. */
export type SubPackageTimes = { sub_package_id: string; from_date: string } & (ShiftTimes | { [K in keyof ShiftTimes]: null });
export type MealBreak = { from_date: string; break_hours: number; meal_over: number };
/** Without a worker: the rule for everyone. Without minutes: the worker follows that one. */
export type ClockOutRule = { id: string; worker_id: string | null; from_date: string; minutes: number | null };
export type PublicHoliday = { day: string; name: string };

/** One attendance record on a timecard. */
export type TimecardRecord = {
  id: string;
  shift: Shift;
  package: string;
  in: string;
  out: string | null;
  counts_from: string;
  /** Later than "out" when a rule allows clocking out early. Not in months approved before there were such rules. */
  counts_until?: string | null;
  /** Only for a late clock-in. "accepted" is empty until an admin decides. */
  late_minutes: number | null;
  late_accepted: boolean | null;
  late_reason: string | null;
  late_decided_by: string | null;
};

/** One day with something on it. See timecard_days in the database, which works out the hours. */
export type TimecardDay = {
  day: string;
  state: "open" | "waiting" | "missed" | "leave" | "unsigned" | "signed";
  /** Empty while a clock-out is missing. */
  nt: number | null;
  ot: number | null;
  bonus: number | null;
  /** An adjustment by an admin. */
  other: number | null;
  other_reason: string | null;
  other_by: string | null;
  packages: string | null;
  records: TimecardRecord[];
  leave_kind: LeaveRequest["kind"] | null;
  /** Identifies exactly these hours. It is sent back when signing. */
  content: string;
  signature_id: string | null;
  signed_at: string | null;
  on_behalf_name: string | null;
  on_behalf_reason: string | null;
};

export type TimecardState = "before" | "empty" | "running" | "fix" | "days" | "worker" | "ready" | "approved";

/** One worker's month. */
export type Timecard = {
  /** The worker's. */
  id: string;
  worker_code: string;
  worker_name: string;
  trade: string | null;
  fin: string | null;
  wp_company: string | null;
  payout_company: string | null;
  nt: number;
  ot: number;
  bonus: number;
  other: number;
  days_recorded: number;
  /** Days to sign, days that an admin must settle first, and late clock-ins to decide. */
  unsigned: number;
  blocked: number;
  late: number;
  state: TimecardState;
  content: string | null;
  worker_signature_id: string | null;
  worker_signed_at: string | null;
  approval_id: string | null;
  admin_name: string | null;
  admin_signature_id: string | null;
  approved_at: string | null;
  days: TimecardDay[];
  /** Only when an admin closed the month early. */
  early_last_day: string | null;
  early_kind: EarlyKind | null;
  early_note: string | null;
  early_by: string | null;
};

export type EarlyKind = "Leave" | "Resigned" | "Other";

/** A month closed before its end, for someone who goes on leave or resigns. */
export type TimecardEarlyClosing = {
  id: string;
  worker_id: string;
  month: string;
  last_day: string;
  kind: EarlyKind;
  note: string | null;
  closed_by_name: string;
  closed_at: string;
  cancelled_at: string | null;
  cancelled_by_name: string | null;
};

/** A late clock-in that no admin has decided. */
export type LateClockIn = {
  id: string;
  worker_id: string;
  worker_code: string;
  worker_name: string;
  attendance_date: string;
  shift: Shift;
  package_code: string;
  clock_in_at: string;
  starts_at: string;
  late_minutes: number;
};

/** One signing of one day, as it was then. */
export type TimecardSign = {
  id: string;
  worker_id: string;
  day: string;
  nt: number;
  ot: number;
  bonus: number;
  other: number;
  packages: string;
  content: string;
  signature_id: string;
  on_behalf_by: string | null;
  on_behalf_name: string | null;
  reason: string | null;
  signed_at: string;
};
/** An admin's mark that a day was looked at, with the hours as they were then. It locks nothing. */
export type TimecardReview = {
  id: string;
  worker_id: string;
  day: string;
  nt: number;
  ot: number;
  bonus: number;
  other: number;
  packages: string;
  content: string;
  reviewed_by_name: string;
  reviewed_at: string;
  undone_at: string | null;
  undone_by_name: string | null;
};
/** One worker's day in the daily check. */
export type WorkerDay = {
  /** The worker's. */
  id: string;
  worker_code: string;
  worker_name: string;
  trade: string | null;
  /** The month is approved, so nothing in it can change. */
  approved: boolean;
  day: TimecardDay;
  reviewed_by_name: string | null;
  reviewed_at: string | null;
};
export type TimecardApproval = {
  id: string;
  worker_id: string;
  month: string;
  admin_name: string;
  approved_at: string;
  reopened_at: string | null;
  reopened_by_name: string | null;
  reopen_reason: string | null;
};

type Translations<K extends string> = Partial<Record<K | `${K}_bn` | `${K}_ta` | `${K}_zh`, string>>;
/** One place on a worker's day, as it was published. What is empty is left out. */
export type RosterPlace = {
  shift: Shift;
  package_id: string;
  sub_package_id?: string;
  role_id?: string;
  contact?: string;
  note?: string;
  briefing?: { place?: string; contact?: string } & Translations<"precautions">;
  day_note?: Translations<"note">;
  /** HH:MM, when the place has a shift with times. */
  starts?: string;
  ends?: string;
};
/** A shift that admins made. Workers still choose Day or Night, its `kind`. */
export type ShiftTime = {
  id: string;
  /** As in the Excel roster. */
  code: string;
  name: string;
  kind: Shift;
  /** HH:MM:SS */
  starts: string;
  ends: string;
  /** Not counted as work. */
  break_minutes: number;
  is_active: boolean;
  created_at: string;
};
/** Days on and off that repeat. A step without a shift takes the one that is chosen for the workers. */
export type RosterPattern = { id: string; name: string; steps: { days: number; on: boolean; shift_id?: string | null }[]; is_active: boolean; created_at: string };
export type WorkerPattern = {
  id: string;
  worker_id: string;
  pattern_id: string;
  from_day: string;
  /** Empty: it goes on. */
  to_day: string | null;
  /** The day of the pattern that from_day is, counted from 1. */
  begin_at: number;
  shift_id: string | null;
  package_id: string;
  sub_package_id: string | null;
  role_id: string | null;
  contact: string | null;
  filled_to: string;
};
export type GridPlace = { shift: Shift; shift_id?: string; package_id: string; sub_package_id?: string; role_id?: string; contact?: string; note?: string };
/** One day of a worker, either with places or off. `by_pattern` is missing on days made by hand. */
export type GridDay = { places?: GridPlace[]; off?: "Off" | "Rest"; by_pattern?: true };
export type RosterDay = {
  worker_id: string;
  day: string;
  plan: RosterPlace[];
  /** The worker had been told something else before. */
  is_change: boolean;
  published_at: string;
  published_by_name: string | null;
  read_at: string | null;
  /** The kiosk where it was read. */
  read_on: string | null;
};
/** A place that an admin plans. Workers see it once it is published. */
export type PlannedPlace = { id: string; shift: Shift; shift_id: string | null; package_id: string; sub_package_id: string | null; role_id: string | null; contact: string | null; note: string | null };
export type RosterBoardRow = {
  worker_id: string;
  worker_code: string;
  worker_name: string;
  trade: string | null;
  places: PlannedPlace[];
  /** The first three wait to be published. "gone" was told to be off the roster. */
  state: "new" | "changed" | "removed" | "sent" | "gone";
  published_at: string | null;
  published_by_name: string | null;
  read_at: string | null;
  read_on: string | null;
};
export type PackageBriefing = {
  package_id: string;
  place: string | null;
  contact: string | null;
  precautions: string | null;
  precautions_bn: string | null;
  precautions_ta: string | null;
  precautions_zh: string | null;
};
export type RosterNote = { day: string; package_id: string; note: string; note_bn: string | null; note_ta: string | null; note_zh: string | null };
export type RoleToConfirm = {
  id: string;
  worker_id: string;
  worker_code: string;
  worker_name: string;
  trade: string | null;
  attendance_date: string;
  shift: Shift;
  clock_in_at: string;
  package_name: string;
  sub_package_name: string;
  package_id: string;
  rostered: RosterPlace[];
};

/** One field that an admin changed. A hidden one says that it changed, not from what to what. */
export type AdminLogChange = { field: string; from?: unknown; to?: unknown; hidden?: true };
export type AdminLogItem = {
  /** What was done to this one, inside an imported file. */
  act?: string;
  worker_id?: string;
  /** The worker's ID and name at that moment. */
  code?: string;
  who?: string;
  about?: string;
  days?: string[];
  until?: string;
  month?: string;
  changes?: AdminLogChange[];
  reason?: string;
};
export type AdminLog = {
  id: number;
  at: string;
  admin_name: string;
  /** Done by the app itself. */
  automatic: boolean;
  action: string;
  items: AdminLogItem[];
  /** More than 1 only for failed sign-ins within one hour. */
  times: number;
};

export type Weekday = "Sunday" | "Monday" | "Tuesday" | "Wednesday" | "Thursday" | "Friday" | "Saturday";
/** One rule: what a stretch of hours on one kind of day pays. */
export type PayLine = {
  name: string;
  when: "Normal day" | "Rest day" | "Public holiday" | "Any day worked" | "Night shift";
  /** Hours of the day after which it starts, and where it stops. */
  from: number;
  to: number | null;
  pays: "times" | "hour" | "day";
  value: number;
  /** The least pay for the work of the whole day, in days of pay, once this rule is reached. */
  floor: number | null;
  /** The column of a worker's own rates that replaces this one. */
  own: "OT" | "Bonus" | "Rest day" | "Public holiday" | null;
};
export type PaySettings = {
  day_hours: number;
  /** Normal hours on a Saturday. Empty: as on other days. */
  saturday_hours?: number | null;
  week_hours: number;
  days_per_week: number;
  rest_day: Weekday;
  /** The least hours to pay in a month. */
  min_hours: number | null;
  unpaid: "working days" | "26 days" | "calendar days";
  /** Normal hours beyond the hours of the week count as overtime. */
  over_week: boolean;
  pay_holidays: boolean;
  pay_leave: boolean;
  annual_first: number;
  annual_step: number;
  annual_max: number;
  sick_days: number;
  hospital_days: number;
};
export type PayRuleSet = { id: string; name: string; note: string | null; basis: "hour" | "month"; is_active: boolean; created_at: string };
export type PayVersion = { id: string; set_id: string; from_date: string; settings: PaySettings; lines: PayLine[]; saved_by_name: string | null; saved_at: string };
export type PayItem = { id: string; name: string; /** A cost is what the company pays on top. It is never on the payslip. */ kind: "allowance" | "deduction" | "cost"; unit: "month" | "day" | "hour" | "rate"; reduces: boolean; is_active: boolean; created_at: string };
export type WorkerPay = {
  id: string;
  worker_id: string;
  from_date: string;
  set_id: string;
  /** Dollars an hour, or a month, as the rule set says. */
  rate: number;
  /** "1.5x" or "24.50" */
  own: Partial<Record<"OT" | "Bonus" | "Rest day" | "Public holiday", string>>;
  /** Amounts by the ID of the pay item. */
  items: Record<string, number>;
  min_hours: number | null;
  rest_day: Weekday | null;
  cpf: boolean;
  /** What the worker costs the company each month. Their own amounts of the same items come first. */
  group_id: string | null;
  saved_by_name: string | null;
  saved_at: string;
};
export type WorkerLeave = {
  worker_id: string;
  joined_on: string;
  /** Empty: as in the pay rules. */
  annual_days: number | null;
  /** The year that the numbers below are about. */
  opening_year: number;
  carried: number;
  annual_used: number;
  sick_used: number;
  hospital_used: number;
};
/** Who is billed for the work. */
export type Client = { id: string; name: string; created_at: string };
/** Dollars an hour that a client is charged, from a day on. */
export type ClaimSheet = { id: string; client_id: string; name: string; created_at: string };
/** A price on a claim sheet: for a role, or a charge without a worker. */
export type ClaimLine = {
  id: string;
  /** The order on the sheet. */
  place: number;
  sheet_id: string;
  /** Empty: every role without a line of its own, or a fixed charge. */
  role_id: string | null;
  /** What the claim calls it. Empty: the name of the role. */
  name: string | null;
  basis: "day" | "hour" | "month" | "fixed";
  price: number;
  /** Hours after these are overtime. */
  day_hours: number;
  /** A monthly price is divided by this for each day worked. Empty: by the working days of the month. */
  month_days: number | null;
  /** Dollars an hour. Empty: as a normal hour. */
  ot_price: number | null;
  /** Times the normal price. Empty: no difference. */
  sunday_times: number | null;
  holiday_times: number | null;
  night_times: number | null;
  night_from: string | null;
  night_to: string | null;
  code: string | null;
  ot_code: string | null;
  ordered: number | null;
  ot_ordered: number | null;
  /** Claimed before Site Pulse. */
  used_before: number;
  ot_used_before: number;
  from_date: string;
  to_date: string | null;
  saved_by_name: string | null;
  saved_at: string;
};
/** A price of a subcontractor, for a role, one worker, or a charge without a worker. The columns mean the same as on a claim sheet. */
export type SubLine = Omit<ClaimLine, "sheet_id" | "code" | "ot_code" | "ordered" | "ot_ordered" | "used_before" | "ot_used_before"> & { company_id: string; worker_id: string | null };
/** What a subcontractor asks for a month, before GST. */
export type CostGroup = { id: string; name: string; created_at: string };
/** Dollars a month by the ID of a pay item of the kind "cost". */
export type CostGroupAmounts = { id: string; group_id: string; from_date: string; items: Record<string, number>; saved_by_name: string | null; saved_at: string };
/** A day without work that is paid as a normal day. */
export type DayMark = { worker_id: string; day: string; kind: "Course" | "Downtime"; note: string | null; saved_by_name: string | null; saved_at: string };
/** For one month only. CPF is the worker's share; Company CPF is a cost of the company. */
export type PayAdjustment = { id: string; worker_id: string; /** Its first day. */ month: string; kind: "Addition" | "Advance" | "Penalty" | "Deduction" | "CPF" | "Company CPF"; amount: number; reason: string | null; saved_by_name: string | null; saved_at: string };
export type PayLoan = { id: string; worker_id: string; amount: number; /** Taken off each month. */ monthly: number; from_month: string; /** From this month on nothing more is taken off. */ ended_month: string | null; reason: string; saved_by_name: string | null; saved_at: string };
export type SubBill = { company_id: string; /** Its first day. */ month: string; number: string | null; amount: number; note: string | null; saved_by_name: string | null; saved_at: string };
export type MonthStep = { status: MonthStatus; by: string; at: string; note?: string; amount?: number; paid_on?: string };
export type MonthStatus = "Submitted" | "Certified" | "Approved" | "Paid";
/** A month that keeps its figures. Without one it is a draft. */
export type MonthState = {
  id: string; kind: "claim" | "pay" | "sub"; /** Its first day. */ month: string; sheet_id: string | null; company_id: string | null; status: MonthStatus;
  /** Before GST. Empty for the pay. */
  amount: number | null; certified: number | null; paid_on: string | null; steps: MonthStep[];
};
/** One worker's month for the boss's report. See claim_month in the database. */
export type ClaimMonth = {
  /** The worker's. */
  id: string;
  worker_code: string;
  worker_name: string;
  company: string | null;
  is_active: boolean;
  days: (Pick<TimecardDay, "day" | "state" | "nt" | "ot" | "bonus" | "other"> & {
    records: { id: string; package_id: string | null; role: string | null; night: boolean; /** Empty while a clock-out is missing. */ hours: number | null; /** When the hours start and end. */ from?: string | null; until?: string | null }[];
  })[];
};
/** A day that is the same for several workers, without their names. See claim_use in the database. */
export type ClaimUse = { id: string; workers: number; day: Omit<ClaimMonth["days"][number], "records"> & { records: Omit<ClaimMonth["days"][number]["records"][number], "id">[] } };
export type RestDaySwap = { id: string; worker_id: string; from_day: string; to_day: string; saved_by_name: string | null };
/** What a leave balance is worked out from. */
export type LeaveFacts = WorkerLeave & {
  settings: Pick<PaySettings, "annual_first" | "annual_step" | "annual_max" | "sick_days" | "hospital_days"> | null;
  rest_day: Weekday;
  swaps: { from: string; to: string }[];
};

type Table<Row, Required extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};

export type AdminRole = "admin" | "site_admin" | "super_admin";
type Profile = {
  id: string;
  full_name: string | null;
  /** "site_admin" is an older name for an admin and means the same. */
  role: AdminRole;
  must_change_password: boolean;
  /** Also companies that are added later. A Super Admin always sees all. */
  all_companies: boolean;
  /** Sees and sets pay. A Super Admin always does. */
  payroll: boolean;
  created_at: string;
};

/** Attendance records kept under one trade. */
export type TradeRecords = { trade: string; records: number; first_day: string; last_day: string };

export type Database = {
  public: {
    Tables: {
      profiles: Table<Profile, "id" | "role">;
      workers: Table<Worker, "worker_code" | "full_name" | "pass_hash">;
      trades: Table<ListItem, "name">;
      companies: Table<Company, "name">;
      admin_companies: Table<{ admin_id: string; company_id: string }, "admin_id" | "company_id">;
      signatures: Table<Signature, "file">;
      sites: Table<ListItem, "name">;
      package_times: Table<PackageTimes, "package_id" | "from_date">;
      sub_package_times: Table<SubPackageTimes, "sub_package_id" | "from_date">;
      meal_breaks: Table<MealBreak, keyof MealBreak>;
      clock_out_rules: Table<ClockOutRule, "from_date">;
      public_holidays: Table<PublicHoliday, keyof PublicHoliday>;
      timecard_signs: Table<TimecardSign, never>;
      timecard_approvals: Table<TimecardApproval, never>;
      timecard_reviews: Table<TimecardReview, never>;
      timecard_early_closings: Table<TimecardEarlyClosing, never>;
      permits: Table<ListItem, "name">;
      ppe_items: Table<ListItem, "name">;
      ppe_sub_items: Table<PpeSubItem, "name" | "ppe_item_id">;
      ppe_issues: Table<PpeIssue, "worker_id" | "ppe_item_id">;
      packages: Table<Package, "code" | "name">;
      sub_packages: Table<SubPackage, "package_id" | "code" | "name">;
      attendance_logs: Table<
        AttendanceLog & { clock_in_location_seen_at: string | null; clock_out_location_seen_at: string | null },
        | "worker_id"
        | "attendance_date"
        | "shift"
        | "package_id"
        | "sub_package_id"
        | "clock_in_at"
        | "status"
      >;
      roster_days: Table<RosterDay, "worker_id" | "day" | "plan" | "is_change" | "published_at">;
      package_briefings: Table<PackageBriefing, "package_id">;
      roster_notes: Table<RosterNote, "day" | "package_id" | "note">;
      shifts: Table<ShiftTime, never>;
      roster_patterns: Table<RosterPattern, never>;
      worker_patterns: Table<WorkerPattern, never>;
      pay_rule_sets: Table<PayRuleSet, never>;
      pay_rule_versions: Table<PayVersion, never>;
      pay_items: Table<PayItem, never>;
      worker_pay: Table<WorkerPay, never>;
      worker_leave: Table<WorkerLeave, never>;
      cost_groups: Table<CostGroup, never>;
      cost_group_amounts: Table<CostGroupAmounts, never>;
      day_marks: Table<DayMark, never>;
      pay_adjustments: Table<PayAdjustment, never>;
      pay_loans: Table<PayLoan, never>;
      rest_day_swaps: Table<RestDaySwap, never>;
      clients: Table<Client, never>;
      claim_sheets: Table<ClaimSheet, never>;
      claim_sheet_packages: Table<{ package_id: string; sheet_id: string }, never>;
      claim_lines: Table<ClaimLine, never>;
      sub_lines: Table<SubLine, never>;
      sub_bills: Table<SubBill, never>;
      month_states: Table<MonthState, never>;
      month_figures: Table<{ state_id: string; sheet: unknown; rows: unknown }, never>;
      month_pay: Table<{ state_id: string; place: number; worker_id: string | null; figures: unknown }, never>;
      payslips: Table<{ id: string; state_id: string; month: string; worker_id: string | null; slip: unknown; shown_by_name: string; shown_at: string }, never>;
      held_clockings: Table<HeldClocking, "key" | "worker_id" | "side" | "at" | "reason">;
      kiosks: Table<Kiosk, "code" | "name" | "pass_hash">;
      kiosk_packages: Table<{ kiosk_id: string; package_id: string }, "kiosk_id" | "package_id">;
      kiosk_phones: Table<KioskPhone, "device_id" | "kiosk_id" | "label">;
      clock_devices: Table<ClockDevice, "log_id" | "side" | "device_id" | "device_type" | "browser">;
      attendance_corrections: Table<
        Correction,
        "worker_id" | "attendance_date" | "shift" | "package_id" | "sub_package_id" | "asked_in_at" | "asked_out_at" | "reason"
      >;
      certificates: Table<Certificate, "worker_id" | "permit_id">;
      face_changes: Table<FaceChange, "worker_id" | "photo">;
      notices: Table<Notice, "body">;
      notice_reads: Table<{ notice_id: string; worker_id: string; read_at: string }, "notice_id" | "worker_id">;
      detail_reports: Table<DetailReport, "worker_id" | "note">;
      leave_requests: Table<LeaveRequest, "worker_id" | "kind" | "from_date" | "to_date">;
      leave_photo_views: Table<LeavePhotoView, "leave_id">;
      app_settings: Table<
        { only_row: boolean; job_token: string; push_public_key: string | null; push_private_key: string | null; job_ran_at: string | null },
        never
      >;
      push_subscriptions: Table<
        { endpoint: string; worker_id: string; p256dh: string; auth: string; language: string; created_at: string },
        "endpoint" | "worker_id" | "p256dh" | "auth"
      >;
      clock_reminders: Table<{ log_id: string; hours: number; sent_at: string }, "log_id" | "hours">;
      admin_logs: Table<AdminLog & { admin_id: string | null; people: string }, never>;
      device_alerts: Table<DeviceAlert, "kind" | "worker_id" | "device_id" | "label">;
    };
    Views: {
      trade_records: { Row: TradeRecords; Relationships: [] };
      admin_log_admins: { Row: { id: string; name: string }; Relationships: [] };
      attendance_report: { Row: AttendanceReportRow; Relationships: [] };
      corrections_report: { Row: CorrectionRow; Relationships: [] };
      attendance_changes_report: { Row: AttendanceChangeRow; Relationships: [] };
      detail_reports_report: { Row: DetailReportRow; Relationships: [] };
      certificates_report: { Row: CertificateRow; Relationships: [] };
      face_changes_report: { Row: FaceChangeRow; Relationships: [] };
      document_expiry: { Row: DocumentExpiry; Relationships: [] };
      notice_audience: { Row: NoticeReader; Relationships: [] };
      notices_report: { Row: NoticeRow; Relationships: [] };
      timecard_last_reviews: { Row: TimecardReview; Relationships: [] };
      early_closings_to_review: { Row: TimecardEarlyClosing & { worker_code: string; worker_name: string }; Relationships: [] };
      late_clock_ins: { Row: LateClockIn; Relationships: [] };
      leave_report: { Row: LeaveRow; Relationships: [] };
      still_clocked_in: { Row: StillClockedIn; Relationships: [] };
      device_alerts_report: { Row: DeviceAlertRow; Relationships: [] };
      location_alerts: { Row: LocationAlert; Relationships: [] };
      roles_to_confirm: { Row: RoleToConfirm; Relationships: [] };
      held_clockings_report: { Row: HeldClockingRow; Relationships: [] };
      ppe_report: { Row: PpeReportRow; Relationships: [] };
    };
    Functions: {
      roster_board: { Args: { p_day: string }; Returns: RosterBoardRow[] };
      roster_week: { Args: { p_from: string }; Returns: { day: string; workers: number; to_publish: number; unread: number }[] };
      assign_roster: {
        Args: { p_day: string; p_workers: string[]; p_shift: Shift; p_package: string; p_sub_package?: string; p_role?: string; p_contact?: string; p_note?: string; p_replace: boolean; p_shift_id?: string };
        Returns: number;
      };
      edit_roster: { Args: { p_id: string; p_shift: Shift; p_package: string; p_sub_package?: string; p_role?: string; p_contact?: string; p_note?: string; p_shift_id?: string }; Returns: undefined };
      roster_grid: { Args: { p_from: string; p_to: string }; Returns: { worker_id: string; days: Record<string, GridDay> }[] };
      save_roster_days: { Args: { p_days: { worker: string; day: string; off?: "Off" | "Rest"; follow?: boolean; places?: GridPlace[] }[] }; Returns: number };
      apply_roster_pattern: {
        Args: {
          p_workers: string[]; p_pattern: string; p_begin: number; p_shift: string | null; p_package: string; p_sub_package: string | null; p_role: string | null;
          p_contact: string; p_from: string; p_to: string; p_replace: boolean;
        };
        Returns: number;
      };
      fill_roster_patterns: { Args: { p_workers: string[]; p_to: string }; Returns: number };
      stop_roster_pattern: { Args: { p_workers: string[]; p_from: string }; Returns: number };
      save_shift: {
        Args: { p_id: string | null; p_code: string; p_name: string; p_kind: Shift; p_starts: string; p_ends: string; p_break: number; p_active: boolean };
        Returns: string;
      };
      save_roster_pattern: { Args: { p_id: string | null; p_name: string; p_steps: RosterPattern["steps"]; p_active: boolean }; Returns: string };
      delete_shift: { Args: { p_id: string }; Returns: undefined };
      delete_roster_pattern: { Args: { p_id: string }; Returns: undefined };
      remove_roster: { Args: { p_ids: string[] }; Returns: number };
      copy_roster: { Args: { p_from: string; p_to: string }; Returns: { copied: number; on_leave: number; kept: number; left_out: number }[] };
      publish_roster: { Args: { p_days: string[] }; Returns: { worker_id: string; day: string; is_change: boolean }[] };
      save_package_briefing: {
        Args: { p_package: string; p_place: string; p_contact: string; p_precautions: string; p_precautions_bn: string; p_precautions_ta: string; p_precautions_zh: string };
        Returns: undefined;
      };
      save_roster_note: { Args: { p_day: string; p_package: string; p_note: string; p_note_bn: string; p_note_ta: string; p_note_zh: string }; Returns: undefined };
      read_roster: { Args: { p_worker: string; p_day: string; p_published_at: string; p_kiosk?: string }; Returns: boolean };
      confirm_role: { Args: { p_log: string; p_role: string }; Returns: undefined };
      my_companies: { Args: Record<never, never>; Returns: string[] };
      set_admin_companies: { Args: { p_admin: string; p_all: boolean; p_companies: string[] }; Returns: undefined };
      move_workers: { Args: { p_workers: string[]; p_trade: string }; Returns: number };
      delete_worker: { Args: { p_worker: string; p_code: string }; Returns: undefined };
      merge_trades: { Args: { p_from: string; p_into: string }; Returns: undefined };
      log_admin_event: { Args: { p_admin: string; p_action: string; p_about?: string; p_changes?: AdminLogChange[] }; Returns: undefined };
      log_failed_sign_in: { Args: { p_email: string }; Returns: undefined };
      claim_login_attempt: {
        Args: { p_worker_code: string };
        Returns: { worker_id: string; pass_hash: string | null; is_locked: boolean }[];
      };
      close_held_clocking: { Args: { p_id: string }; Returns: undefined };
      claim_kiosk_login: { Args: { p_code: string }; Returns: { kiosk_id: string; pass_hash: string | null; is_locked: boolean }[] };
      start_kiosk_session: { Args: { p_kiosk: string; p_device: string; p_label: string }; Returns: string };
      nearest_faces: { Args: { p_face: number[] }; Returns: { worker_id: string; distance: number }[] };
      find_kiosk_workers: { Args: { p_query: string; p_limit: number }; Returns: { id: string; worker_code: string; full_name: string }[] };
      save_kiosk: { Args: { p_id: string | null; p_code: string; p_name: string; p_packages: string[]; p_pass_hash?: string }; Returns: string };
      set_kiosk_active: { Args: { p_id: string; p_active: boolean }; Returns: undefined };
      set_kiosk_password: { Args: { p_id: string; p_pass_hash: string }; Returns: undefined };
      delete_kiosk: { Args: { p_id: string }; Returns: undefined };
      sign_out_kiosk_phone: { Args: { p_device: string }; Returns: undefined };
      decide_correction: {
        Args: { p_id: string; p_approve: boolean; p_in?: string; p_out?: string; p_note?: string };
        Returns: undefined;
      };
      decide_leave: {
        Args: { p_id: string; p_approve: boolean; p_note?: string; p_unpaid_days?: number };
        Returns: undefined;
      };
      leave_facts: { Args: { p_workers?: string[] }; Returns: LeaveFacts[] };
      save_pay_rules: { Args: { p_items: unknown; p_sets: unknown; p_from: string; p_reason?: string }; Returns: undefined };
      set_pay_rules_active: { Args: { p_set: string; p_active: boolean }; Returns: undefined };
      delete_pay_rules: { Args: { p_set: string; p_from?: string }; Returns: undefined };
      delete_pay_item: { Args: { p_item: string }; Returns: undefined };
      save_worker_pay: { Args: { p_rows: unknown; p_reason?: string }; Returns: number };
      save_cost_group: { Args: { p_id: string | null; p_name: string; p_from: string; p_items: unknown }; Returns: undefined };
      delete_cost_group: { Args: { p_id: string }; Returns: undefined };
      set_last_day: { Args: { p_worker: string; p_day: string | null }; Returns: undefined };
      mark_days: { Args: { p_workers: string[]; p_from: string; p_to: string; p_kind: string | null; p_note: string | null }; Returns: number };
      save_pay_adjustment: { Args: { p_id: string | null; p_worker: string; p_month: string; p_kind: string; p_amount: number; p_reason: string | null }; Returns: undefined };
      delete_pay_adjustment: { Args: { p_id: string }; Returns: undefined };
      save_pay_loan: { Args: { p_worker: string; p_amount: number; p_monthly: number; p_from: string; p_reason: string }; Returns: undefined };
      end_pay_loan: { Args: { p_id: string; p_month: string | null }; Returns: undefined };
      delete_pay_loan: { Args: { p_id: string }; Returns: undefined };
      save_claim_sheets: { Args: { p_clients: unknown; p_sheets: unknown; p_packages: unknown; p_lines: unknown }; Returns: number };
      delete_claim_line: { Args: { p_id: string }; Returns: undefined };
      delete_claim_sheet: { Args: { p_id: string }; Returns: undefined };
      claim_use: { Args: { p_month: string }; Returns: ClaimUse[] };
      delete_client: { Args: { p_id: string }; Returns: undefined };
      set_subcontractor: { Args: { p_company: string; p_on: boolean }; Returns: undefined };
      save_sub_lines: { Args: { p_lines: unknown }; Returns: number };
      delete_sub_line: { Args: { p_id: string }; Returns: undefined };
      save_sub_bill: { Args: { p_company: string; p_month: string; p_number: string | null; p_amount: number | null; p_note: string | null }; Returns: undefined };
      keep_month: { Args: { p_admin: string; p_kind: MonthState["kind"]; p_month: string; p_ref: string | null; p_amount: number; p_note: string | null; p_sheet: unknown; p_rows: unknown; p_pay: unknown }; Returns: undefined };
      move_month: { Args: { p_id: string; p_status: string; p_amount: number | null; p_paid_on: string | null; p_note: string | null }; Returns: undefined };
      show_payslips: { Args: { p_admin: string; p_state: string; p_slips: unknown }; Returns: number };
      hide_payslips: { Args: { p_state: string; p_reason: string }; Returns: undefined };
      set_legal_name: { Args: { p_company: string; p_name: string | null }; Returns: undefined };
      undo_month: { Args: { p_id: string; p_status: string; p_reason: string }; Returns: undefined };
      set_claim_role: { Args: { p_logs: string[]; p_role: string }; Returns: undefined };
      claim_month: { Args: { p_month: string }; Returns: ClaimMonth[] };
      delete_worker_pay: { Args: { p_id: string }; Returns: undefined };
      swap_rest_day: { Args: { p_workers: string[]; p_from: string; p_to?: string }; Returns: undefined };
      timecards: { Args: { p_month: string; p_worker?: string }; Returns: Timecard[] };
      set_package_times: {
        Args: { p_package: string; p_from: string; p_day_start: string; p_day_end: string; p_night_start: string; p_night_end: string };
        Returns: undefined;
      };
      set_sub_package_times: {
        Args: { p_sub_package: string; p_from: string; p_day_start?: string; p_day_end?: string; p_night_start?: string; p_night_end?: string };
        Returns: undefined;
      };
      set_meal_break: { Args: { p_from: string; p_hours: number; p_over: number }; Returns: undefined };
      set_clock_out_rule: { Args: { p_workers: string[] | null; p_from: string; p_minutes: number | null }; Returns: undefined };
      save_attendance: {
        Args: {
          p_log: string | null; p_worker: string | null; p_day: string; p_shift: Shift; p_package: string; p_sub_package: string;
          p_in: string; p_out: string | null; p_reason: string; p_seen_in?: string | null; p_seen_out?: string | null;
        };
        Returns: string;
      };
      delete_attendance: { Args: { p_log: string; p_reason: string; p_seen_in: string; p_seen_out: string | null }; Returns: undefined };
      bring_back_attendance: { Args: { p_change: string; p_reason: string }; Returns: undefined };
      correct_times: { Args: { p_log: string; p_in: string; p_out: string; p_reason: string }; Returns: undefined };
      decide_late: { Args: { p_log: string; p_accept: boolean; p_reason?: string }; Returns: undefined };
      adjust_timecard: { Args: { p_worker: string; p_day: string; p_hours: number; p_reason: string }; Returns: undefined };
      sign_timecard_days: { Args: { p_worker: string; p_seen: Record<string, string> }; Returns: undefined };
      sign_timecard_month: { Args: { p_worker: string; p_month: string; p_seen: string }; Returns: undefined };
      sign_timecard_on_behalf: { Args: { p_worker: string; p_seen: Record<string, string>; p_reason: string }; Returns: undefined };
      approve_timecards: { Args: { p_month: string; p_seen: Record<string, string> }; Returns: undefined };
      reopen_timecard: { Args: { p_worker: string; p_month: string; p_reason: string }; Returns: undefined };
      close_timecards_early: { Args: { p_workers: string[]; p_last_day: string; p_kind: EarlyKind; p_note?: string }; Returns: undefined };
      timecard_review_counts: { Args: { p_month: string }; Returns: { id: string; to_review: number }[] };
      timecards_of_day: { Args: { p_day: string }; Returns: WorkerDay[] };
      review_timecard_days: { Args: { p_seen: Record<string, Record<string, string>> }; Returns: number };
      review_timecard_months: { Args: { p_month: string; p_seen: Record<string, string> }; Returns: number };
      undo_timecard_review: { Args: { p_worker: string; p_day: string }; Returns: undefined };
      cancel_early_closing: { Args: { p_worker: string; p_month: string }; Returns: undefined };
      open_leave_photo: { Args: { p_id: string }; Returns: string | null };
      claim_clock_reminders: { Args: Record<never, never>; Returns: DueReminder[] };
      resolve_detail_report: {
        Args: { p_id: string; p_reply?: string };
        Returns: undefined;
      };
      record_device: {
        Args: { p_worker_id: string; p_device_id: string; p_label: string };
        Returns: undefined;
      };
      flag_missed_clock_outs: {
        Args: { p_max_hours: number; p_worker_id?: string };
        Returns: undefined;
      };
    };
    Enums: Record<never, never>;
    CompositeTypes: Record<never, never>;
  };
};
