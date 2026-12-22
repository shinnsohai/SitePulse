-- SitePulse SG: initial schema, security and storage.

-- ---------------------------------------------------------------- tables

-- Admin accounts live in Supabase Auth. A user is only an admin if a row
-- exists here, so open sign-ups on the project never grant access.
create table public.profiles (
  id uuid primary key references auth.users (id) on delete cascade,
  full_name text,
  role text not null check (role in ('admin', 'site_admin')),
  created_at timestamptz not null default now()
);

create table public.workers (
  id uuid primary key default gen_random_uuid(),
  worker_code text not null unique check (worker_code = upper(btrim(worker_code)) and worker_code <> ''),
  full_name text not null,
  pass_hash text not null,
  trade text,
  is_active boolean not null default true,
  face_descriptor jsonb check (
    face_descriptor is null
    or (jsonb_typeof(face_descriptor) = 'array' and jsonb_array_length(face_descriptor) = 128)
  ),
  face_reference_url text, -- object path inside the private face-captures bucket
  enrolled_at timestamptz,
  failed_attempts integer not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

create table public.packages (
  id uuid primary key default gen_random_uuid(),
  code text not null unique,
  name text not null,
  site_lat double precision check (site_lat between -90 and 90),
  site_lng double precision check (site_lng between -180 and 180),
  geofence_radius_m integer not null default 500 check (geofence_radius_m > 0),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check ((site_lat is null) = (site_lng is null))
);

create table public.sub_packages (
  id uuid primary key default gen_random_uuid(),
  package_id uuid not null references public.packages (id) on delete cascade,
  code text not null,
  name text not null,
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (package_id, code),
  unique (id, package_id)
);

create table public.attendance_logs (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete restrict,
  attendance_date date not null,
  shift text not null check (shift in ('Day', 'Night')),
  package_id uuid not null references public.packages (id) on delete restrict,
  sub_package_id uuid not null,
  clock_in_at timestamptz not null,
  clock_in_lat double precision not null,
  clock_in_lng double precision not null,
  clock_in_distance_m double precision,
  clock_in_within_fence boolean not null default true,
  clock_in_photo_url text,
  clock_in_face_match_score double precision,
  clock_out_at timestamptz,
  clock_out_lat double precision,
  clock_out_lng double precision,
  clock_out_distance_m double precision,
  clock_out_within_fence boolean,
  clock_out_photo_url text,
  clock_out_face_match_score double precision,
  total_hours numeric(5, 2),
  status text not null check (status in ('Clocked In', 'Completed', 'Flagged')),
  flag_reason text,
  -- Set when a worker never clocked out and has since started a new shift.
  missed_clock_out boolean not null default false,
  created_at timestamptz not null default now(),
  check (clock_out_at is null or clock_out_at >= clock_in_at),
  -- The sub-package must belong to the chosen package.
  foreign key (sub_package_id, package_id)
    references public.sub_packages (id, package_id) on delete restrict
);

create index attendance_logs_date_idx on public.attendance_logs (attendance_date desc, clock_in_at desc);
create index attendance_logs_worker_idx on public.attendance_logs (worker_id, attendance_date desc);
create index attendance_logs_package_idx on public.attendance_logs (package_id, attendance_date desc);
create index attendance_logs_sub_package_idx on public.attendance_logs (sub_package_id, package_id);

-- A double tap or a second phone can never open two shifts for one worker.
create unique index attendance_logs_one_open_shift_idx
  on public.attendance_logs (worker_id)
  where clock_out_at is null and not missed_clock_out;

-- ------------------------------------------------------------- functions

create function public.set_total_hours() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.total_hours := case
    when new.clock_out_at is null then null
    else round((extract(epoch from (new.clock_out_at - new.clock_in_at)) / 3600)::numeric, 2)
  end;
  return new;
end $$;

create trigger attendance_logs_total_hours
  before insert or update of clock_in_at, clock_out_at, total_hours on public.attendance_logs
  for each row execute function public.set_total_hours();

create function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'site_admin')
  );
$$;

-- Counts the attempt BEFORE the PIN is checked, under a row lock, so parallel
-- guesses cannot slip past the limit. The 5th attempt locks the ID for 15
-- minutes; a correct PIN resets both columns.
create function public.claim_login_attempt(p_worker_code text)
returns table (worker_id uuid, pass_hash text, is_locked boolean)
language plpgsql set search_path = '' as $$
declare
  w public.workers%rowtype;
begin
  select * into w from public.workers
    where worker_code = p_worker_code and is_active
    for update;
  if not found then return; end if;

  if w.locked_until > now() then
    return query select w.id, null::text, true;
    return;
  end if;

  if w.failed_attempts + 1 >= 5 then
    update public.workers set failed_attempts = 0, locked_until = now() + interval '15 minutes' where id = w.id;
  else
    update public.workers set failed_attempts = w.failed_attempts + 1, locked_until = null where id = w.id;
  end if;
  return query select w.id, w.pass_hash, false;
end $$;

-- Closes shifts left open longer than p_max_hours and flags them for review.
create function public.close_missed_shifts(p_worker_id uuid, p_max_hours integer)
returns void
language sql set search_path = '' as $$
  update public.attendance_logs
  set missed_clock_out = true,
      status = 'Flagged',
      flag_reason = concat_ws('; ', flag_reason, 'Missed Clock Out')
  where worker_id = p_worker_id
    and clock_out_at is null
    and not missed_clock_out
    and clock_in_at <= now() - make_interval(hours => p_max_hours);
$$;

-- ------------------------------------------------------------------ view

-- Flat report used by the dashboard, the attendance table and the CSV export.
-- security_invoker keeps the row level security of the base tables in force.
create view public.attendance_report with (security_invoker = true) as
select
  l.*,
  w.worker_code,
  w.full_name as worker_name,
  w.trade,
  w.face_reference_url,
  p.code as package_code,
  p.name as package_name,
  p.geofence_radius_m,
  s.code as sub_package_code,
  s.name as sub_package_name
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id;

-- -------------------------------------------------------------- security

alter table public.profiles enable row level security;
alter table public.workers enable row level security;
alter table public.packages enable row level security;
alter table public.sub_packages enable row level security;
alter table public.attendance_logs enable row level security;

create policy "own profile" on public.profiles for select to authenticated using (id = (select auth.uid()));
create policy "admins manage workers" on public.workers for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins manage packages" on public.packages for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins manage sub-packages" on public.sub_packages for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins read attendance" on public.attendance_logs for select to authenticated
  using ((select public.is_admin()));

-- Explicit grants: nothing for anon, and admins can never read back PIN hashes
-- or face descriptors through the API.
revoke all on public.profiles, public.workers, public.packages, public.sub_packages,
  public.attendance_logs, public.attendance_report from anon, authenticated;

grant usage on schema public to authenticated, service_role;
grant all on public.profiles, public.workers, public.packages, public.sub_packages,
  public.attendance_logs, public.attendance_report to service_role;

grant select on public.profiles, public.attendance_logs, public.attendance_report to authenticated;
grant select, insert, update, delete on public.packages, public.sub_packages to authenticated;
grant select (id, worker_code, full_name, trade, is_active, face_reference_url, enrolled_at, created_at)
  on public.workers to authenticated;
grant insert (worker_code, full_name, trade, pass_hash, is_active) on public.workers to authenticated;
grant update (full_name, trade, pass_hash, is_active, face_descriptor, face_reference_url,
  enrolled_at, failed_attempts, locked_until) on public.workers to authenticated;

revoke execute on function public.claim_login_attempt(text), public.close_missed_shifts(uuid, integer),
  public.is_admin(), public.set_total_hours() from public, anon, authenticated;
grant execute on function public.claim_login_attempt(text), public.close_missed_shifts(uuid, integer)
  to service_role;
grant execute on function public.is_admin() to authenticated, service_role;

-- --------------------------------------------------------------- storage

-- Private bucket. Uploads go through the server with the service role key;
-- admins get read access for signed URLs.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('face-captures', 'face-captures', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create policy "admins read face captures" on storage.objects for select to authenticated
  using (bucket_id = 'face-captures' and (select public.is_admin()));
