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
  /** Names from the permits list. */
  permits: string[];
  named_employer: string | null;
  wp_no: string | null;
  nationality: string | null;
  date_of_birth: string | null;
  passport_no: string | null;
  /** Names from the sites list. */
  sites: string[];
  /** Codes of the packages the worker is assigned to. */
  packages: string[];
  is_active: boolean;
  face_descriptor: number[] | null;
  face_reference_url: string | null;
  enrolled_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
};

/** An entry in a list that admins keep, such as a trade or a site. */
export type ListItem = {
  id: string;
  name: string;
  is_active: boolean;
  created_at: string;
};

export type Package = {
  id: string;
  code: string;
  name: string;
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
  worker_id: string;
  /** The worker's trade at clock-in. */
  trade: string | null;
  attendance_date: string;
  shift: Shift;
  package_id: string;
  sub_package_id: string;
  clock_in_at: string;
  clock_in_lat: number;
  clock_in_lng: number;
  clock_in_distance_m: number | null;
  clock_in_within_fence: boolean;
  clock_in_photo_url: string | null;
  /** The enrolled face this clock-in was compared with. */
  clock_in_reference_url: string | null;
  clock_in_face_match_score: number | null;
  clock_out_at: string | null;
  clock_out_lat: number | null;
  clock_out_lng: number | null;
  clock_out_distance_m: number | null;
  clock_out_within_fence: boolean | null;
  clock_out_photo_url: string | null;
  clock_out_reference_url: string | null;
  clock_out_face_match_score: number | null;
  total_hours: number | null;
  status: AttendanceStatus;
  flag_reason: string | null;
  missed_clock_out: boolean;
  created_at: string;
};

export type PpeSubItem = ListItem & { ppe_item_id: string };

/** One clock-in or clock-out made outside the geofence. */
export type LocationAlert = {
  log_id: string;
  side: "in" | "out";
  worker_id: string;
  package_id: string;
  sub_package_id: string;
  attendance_date: string;
  at: string;
  lat: number;
  lng: number;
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

export type PpeReportRow = PpeIssue & {
  worker_code: string;
  worker_name: string;
  trade: string | null;
  worker_is_active: boolean;
  item_name: string;
  sub_item_name: string | null;
};

export type AttendanceReportRow = AttendanceLog & {
  worker_code: string;
  worker_name: string;
  package_code: string;
  package_name: string;
  geofence_radius_m: number;
  sub_package_code: string;
  sub_package_name: string;
};

type Table<Row, Required extends keyof Row> = {
  Row: Row;
  Insert: Pick<Row, Required> & Partial<Row>;
  Update: Partial<Row>;
  Relationships: [];
};

type Profile = {
  id: string;
  full_name: string | null;
  role: "admin" | "site_admin";
  created_at: string;
};

export type Database = {
  public: {
    Tables: {
      profiles: Table<Profile, "id" | "role">;
      workers: Table<Worker, "worker_code" | "full_name" | "pass_hash">;
      trades: Table<ListItem, "name">;
      sites: Table<ListItem, "name">;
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
        | "clock_in_lat"
        | "clock_in_lng"
        | "status"
      >;
    };
    Views: {
      attendance_report: { Row: AttendanceReportRow; Relationships: [] };
      location_alerts: { Row: LocationAlert; Relationships: [] };
      ppe_report: { Row: PpeReportRow; Relationships: [] };
    };
    Functions: {
      claim_login_attempt: {
        Args: { p_worker_code: string };
        Returns: { worker_id: string; pass_hash: string | null; is_locked: boolean }[];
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
