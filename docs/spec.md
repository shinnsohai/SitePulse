# Project: SitePulse SG — Construction Manpower Attendance Web App (Next.js + Supabase)

Build a production-ready, mobile-first **Manpower Attendance & Verification Web App** backed by **Supabase** (PostgreSQL + Auth + Storage).

## 1. Tech Stack & Architecture
- **Frontend:** Next.js (App Router, TypeScript), Tailwind CSS, shadcn/ui, Lucide Icons
- **Charts & UI:** Recharts (for interactive daily/weekly attendance analytics)
- **Backend / Database:** Supabase (`@supabase/supabase-js`, `@supabase/ssr`)
- **Face Recognition (Client-side, zero API cost):** `face-api.js` (using `tinyFaceDetector`, `faceLandmark68Net`, and `faceRecognitionNet` to extract and compare 128-dimension face descriptors in the browser). Load models from `/public/models` or a reliable CDN fallback.
- **Geolocation:** Browser `navigator.geolocation.getCurrentPosition()` + Haversine distance check against preset site coordinates.

---

## 2. Database Schema (Generate `supabase/migrations/001_init.sql`)
Create the following tables in Supabase with proper foreign keys and indexes:

1. **`admin_users`** (or use Supabase Auth with a `profiles` table where `role IN ('admin', 'site_admin')`)
2. **`workers`**
   - `id` (uuid, PK)
   - `worker_code` (text, unique, not null — preset ID/FIN/Passport suffix or company Pass ID)
   - `full_name` (text, not null)
   - `pass_hash` / `pin_code` (text, not null — preset behind the scenes by admin)
   - `trade` (text)
   - `is_active` (boolean, default true)
   - `face_descriptor` (jsonb, nullable — stores the 128-float array enrolled on first login)
   - `face_reference_url` (text, nullable — stored in Supabase Storage bucket `face-captures`)
   - `enrolled_at` (timestamptz, nullable)
   - `created_at` (timestamptz, default now())
3. **`packages`** (Main client/site scopes, e.g., CSA, Scaffolding, Lifting, MEP-Support)
   - `id` (uuid, PK)
   - `code` (text, unique)
   - `name` (text, not null)
   - `site_lat` (double precision, nullable — optional geofence center)
   - `site_lng` (double precision, nullable)
   - `geofence_radius_m` (integer, default 500)
   - `is_active` (boolean, default true)
4. **`sub_packages`** (Specific zones/levels under each package, e.g., FAB B1, L2, L3, Water Tank)
   - `id` (uuid, PK)
   - `package_id` (uuid, FK -> `packages.id`)
   - `code` (text)
   - `name` (text, not null)
   - `is_active` (boolean, default true)
5. **`attendance_logs`**
   - `id` (uuid, PK)
   - `worker_id` (uuid, FK -> `workers.id`)
   - `attendance_date` (date, not null)
   - `shift` (text, check in `('Day', 'Night')`)
   - `package_id` (uuid, FK -> `packages.id`)
   - `sub_package_id` (uuid, FK -> `sub_packages.id`)
   - `clock_in_at` (timestamptz, not null)
   - `clock_in_lat` (double precision, not null)
   - `clock_in_lng` (double precision, not null)
   - `clock_in_distance_m` (double precision, nullable)
   - `clock_in_within_fence` (boolean, default true)
   - `clock_in_photo_url` (text)
   - `clock_in_face_match_score` (double precision)
   - `clock_out_at` (timestamptz, nullable)
   - `clock_out_lat` (double precision, nullable)
   - `clock_out_lng` (double precision, nullable)
   - `clock_out_distance_m` (double precision, nullable)
   - `clock_out_within_fence` (boolean, nullable)
   - `clock_out_photo_url` (text, nullable)
   - `clock_out_face_match_score` (double precision, nullable)
   - `total_hours` (numeric(5,2), nullable — auto-calculated on clock out)
   - `status` (text, check in `('Clocked In', 'Completed', 'Flagged')`)
   - `flag_reason` (text, nullable — e.g., 'Outside Geofence', 'Low Face Match')
   - `created_at` (timestamptz, default now())

Also include:
- A Supabase Storage bucket script for `face-captures` (private/authenticated read for admins, insert via server action/API).
- Seed data script (`supabase/seed.sql`) with sample workers (preset IDs like `W001`/`1234`, `W002`/`5678`), packages (`CSA`, `Scaffolding`, `Lifting`), and sub-packages (`FAB B1`, `L2`, `L3`, `Water Tank`).

---

## 3. Core Flows & Features

### A. Worker Portal (`/worker`) — Mobile-First
1. **Preset ID Pass Login:**
   - Worker enters their preset `Worker ID` + `Passcode/PIN` (verified against `workers` table via a secure Next.js Server Action / API route using the Supabase Service Role key on the server, issuing a signed session cookie).
   - No self-registration allowed; only preset IDs created by Admin can log in.
2. **First-Login Face Enrollment (`/worker/enroll`):**
   - If `face_descriptor` is null, redirect immediately to Face Enrollment.
   - Live camera feed with a circular face guide overlay.
   - Capture 1 clear selfie -> extract 128-d descriptor using `face-api.js` -> upload photo to Supabase Storage -> save `face_descriptor`, `face_reference_url`, and `enrolled_at` to `workers`.
3. **Shift, Package & Sub-Package Selection:**
   - Prominent toggle buttons for **Day Shift** vs **Night Shift**.
   - Cascading dropdowns: **Package** -> **Sub-Package** (filtered dynamically by the selected package).
4. **Geolocation + Face Scan Clock In / Clock Out:**
   - One-tap **Clock In** (or **Clock Out** if an open shift exists).
   - Automatically requests high-accuracy GPS (`enableHighAccuracy: true`), computes distance from the selected Package's site coordinates, and marks `within_fence = true/false`.
   - Opens live camera -> runs `face-api.js` Euclidean distance comparison against the worker's stored `face_descriptor` (match threshold: distance `< 0.55` for verified).
   - Uploads the verification snapshot to Supabase Storage (`face-captures/{worker_id}/{date}_{type}.jpg`) and writes the record to `attendance_logs`.
   - If GPS is outside the geofence OR face match is borderline/failed, still allow the submission only if you want audit capture, OR clearly display a warning and save with `status = 'Flagged'` and `flag_reason`.
   - Show a clean confirmation card with timestamp, shift, package/sub-package, GPS coordinates, and match status.

### B. Admin Backend Dashboard (`/admin`) — Desktop & Tablet Responsive
Protected by Supabase Auth (Email/Password login for admins).

1. **Daily Attendance Overview & Interactive Charts:**
   - Date picker + live filters (Shift: All/Day/Night, Package, Sub-Package, Status).
   - **KPI Cards:** Total Active Workers, Clocked In Today, Completed Shifts, Flagged Exceptions (Geofence / Face Mismatch).
   - **Interactive Recharts Visualizations:**
     - Stacked Bar Chart: **Headcount by Package & Shift (Day vs Night)**.
     - Donut/Pie Chart: **Status Breakdown (Clocked In / Completed / Flagged)**.
     - Trend Line Chart: **Last 7 Days Daily Attendance Volume**.
2. **Live Attendance Table (`/admin/attendance`):**
   - Searchable, sortable table showing Worker, Shift, Package / Sub-Package, Clock In/Out times, Total Hours, GPS Badge (link to Google Maps coordinates + distance in meters), Face Match Score Badge, and clickable **Before/After Selfie Thumbnails** modal.
   - **Export to CSV** button matching the current active filters (ready for payroll and billing reconciliation).
3. **Preset ID Pass & Worker Management (`/admin/workers`):**
   - Add new workers with preset `Worker ID`, `Full Name`, `Trade`, and `PIN/Passcode`.
   - Bulk CSV import option for onboarding crews quickly.
   - View Face Enrollment status (`Enrolled` / `Pending`) and button to **Reset Face Enrollment** if a worker needs to re-scan.
   - Toggle Active / Inactive status.
4. **Package & Sub-Package Config (`/admin/packages`):**
   - CRUD interface to create/edit Packages (with optional GPS latitude, longitude, and geofence radius in meters) and nested Sub-Packages.

---

## 4. Environment Variables & Setup Instructions
Provide:
1. `.env.local.example` with `NEXT_PUBLIC_SUPABASE_URL`, `NEXT_PUBLIC_SUPABASE_ANON_KEY`, and `SUPABASE_SERVICE_ROLE_KEY`.
2. Step-by-step commands to install dependencies, push the SQL migration + seed data to Supabase, download `face-api.js` model files into `/public/models`, and run the dev server.
3. Build cleanly with zero TypeScript errors and clean mobile UX (large tap targets for construction workers wearing gloves or working in bright daylight).
