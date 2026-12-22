// Written by hand to match supabase/migrations. Keep both in step. Generated
// types would lose the narrow unions below, so do not overwrite this file.
export type Shift = "Day" | "Night";
export type AttendanceStatus = "Clocked In" | "Completed" | "Flagged";

type Worker = {
  id: string;
  worker_code: string;
  full_name: string;
  pass_hash: string;
  trade: string | null;
  is_active: boolean;
  face_descriptor: number[] | null;
  face_reference_url: string | null;
  enrolled_at: string | null;
  failed_attempts: number;
  locked_until: string | null;
  created_at: string;
};

export type Trade = {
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
      trades: Table<Trade, "name">;
      packages: Table<Package, "code" | "name">;
      sub_packages: Table<SubPackage, "package_id" | "code" | "name">;
      attendance_logs: Table<
        AttendanceLog,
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
