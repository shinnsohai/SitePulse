-- Leave requests with private photos, and reminders to clock out.
-- Safe to run while the earlier version of the app is still live.

-- ----------------------------------------------------------------------- leave

create table public.leave_requests (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  kind text not null check (kind in ('Leave', 'MC', 'Other')),
  from_date date not null,
  to_date date not null,
  note text check (length(note) <= 300),
  -- Inside the private leave-photos bucket. Emptied 12 months after the last day.
  photo_path text,
  photo_deleted_at timestamptz,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected', 'Cancelled')),
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_by_name text,
  decision_note text check (length(decision_note) <= 300),
  created_at timestamptz not null default now()
);
create index leave_requests_worker_idx on public.leave_requests (worker_id, from_date);
create index leave_requests_dates_idx on public.leave_requests (from_date, to_date);
create index leave_requests_decided_by_idx on public.leave_requests (decided_by);

-- The messages below are shown to people as they are (error code P0001).
create function public.check_new_leave() returns trigger
language plpgsql set search_path = '' as $$
declare
  today date := (now() at time zone 'Asia/Singapore')::date;
begin
  if new.to_date < new.from_date then
    raise exception 'The last day must be on or after the first day.';
  end if;
  if new.from_date < today - 30 then
    raise exception 'The first day is more than 30 days ago. Ask your supervisor.';
  end if;
  if new.to_date > today + 365 then
    raise exception 'The last day is more than a year away. Ask your supervisor.';
  end if;
  -- One at a time for each worker, so that a double tap cannot save it twice.
  perform pg_advisory_xact_lock(hashtextextended('leave ' || new.worker_id, 0));
  if exists (
    select 1 from public.leave_requests r
    where r.worker_id = new.worker_id and r.status in ('Pending', 'Approved')
      and r.from_date <= new.to_date and r.to_date >= new.from_date
  ) then
    raise exception 'You already asked for leave on some of these days.';
  end if;
  return new;
end $$;
create trigger check_new_leave before insert on public.leave_requests
  for each row execute function public.check_new_leave();

-- Decides a pending request, or cancels an approved one.
create function public.decide_leave(p_id uuid, p_approve boolean, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  was text;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can decide this.' using errcode = '42501';
  end if;
  select status into was from public.leave_requests where id = p_id for update;
  if not found or not (was = 'Pending' or (was = 'Approved' and not p_approve)) then
    raise exception 'Another admin has already decided this. Refresh the page.';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why, so that the worker knows.';
  end if;
  update public.leave_requests
  set status = case when p_approve then 'Approved' when was = 'Approved' then 'Cancelled' else 'Rejected' end,
      decided_at = now(),
      decided_by = auth.uid(),
      decided_by_name = (select full_name from public.profiles where id = auth.uid()),
      decision_note = nullif(btrim(p_note), '')
  where id = p_id;
end $$;

-- ---------------------------------------------------------------- leave photos

-- Medical certificates. There is no storage policy on purpose: nobody can read this
-- bucket directly. The app shows a photo only after writing down who opened it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('leave-photos', 'leave-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;

create table public.leave_photo_views (
  id bigint generated always as identity primary key,
  leave_id uuid not null references public.leave_requests (id) on delete cascade,
  viewed_at timestamptz not null default now(),
  viewed_by uuid references public.profiles (id) on delete set null,
  viewer_name text,
  -- The worker opened their own photo.
  by_worker boolean not null default false
);
create index leave_photo_views_leave_idx on public.leave_photo_views (leave_id, viewed_at);
create index leave_photo_views_viewed_by_idx on public.leave_photo_views (viewed_by);

-- Writes down that this admin opened the photo, and says where it is.
create function public.open_leave_photo(p_id uuid) returns text
language plpgsql security definer set search_path = '' as $$
declare
  found_path text;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can open this.' using errcode = '42501';
  end if;
  select photo_path into found_path from public.leave_requests where id = p_id;
  if found_path is not null then
    insert into public.leave_photo_views (leave_id, viewed_by, viewer_name)
    values (p_id, auth.uid(), (select full_name from public.profiles where id = auth.uid()));
  end if;
  return found_path;
end $$;

create view public.leave_report with (security_invoker = true) as
select r.*, w.worker_code, w.full_name as worker_name, w.trade, w.packages, w.sub_packages
from public.leave_requests r join public.workers w on w.id = r.worker_id;

-- ------------------------------------------------------------------- reminders

-- One row. The app makes the notification keys the first time they are needed.
create table public.app_settings (
  only_row boolean primary key default true check (only_row),
  -- What the scheduled job shows to prove that it is the job.
  job_token text not null default replace(gen_random_uuid()::text || gen_random_uuid()::text, '-', ''),
  push_public_key text,
  push_private_key text,
  job_ran_at timestamptz
);
insert into public.app_settings default values;

-- A phone that a worker turned reminders on for. It belongs to whoever did so last.
create table public.push_subscriptions (
  endpoint text primary key check (length(endpoint) <= 1000),
  worker_id uuid not null references public.workers (id) on delete cascade,
  p256dh text not null check (length(p256dh) <= 200),
  auth text not null check (length(auth) <= 100),
  language text not null default 'en',
  created_at timestamptz not null default now()
);
create index push_subscriptions_worker_idx on public.push_subscriptions (worker_id);

create table public.clock_reminders (
  log_id uuid not null references public.attendance_logs (id) on delete cascade,
  hours smallint not null check (hours in (12, 14)),
  sent_at timestamptz not null default now(),
  primary key (log_id, hours)
);

-- Marks the reminders that are due as sent and returns the phones to send them to, so that
-- two runs at once cannot both send one. After 16 hours the record is a missed clock-out.
create function public.claim_clock_reminders()
returns table (log_id uuid, hours smallint, clock_in_at timestamptz, endpoint text, p256dh text, auth text, language text)
language sql set search_path = '' as $$
  with due as (
    select l.id, l.worker_id, l.clock_in_at,
      (case when l.clock_in_at <= now() - interval '14 hours' then 14 else 12 end)::smallint as hours
    from public.attendance_logs l
    join public.workers w on w.id = l.worker_id and w.is_active
    where l.clock_out_at is null and not l.missed_clock_out
      and l.clock_in_at <= now() - interval '12 hours' and l.clock_in_at > now() - interval '16 hours'
      and exists (select 1 from public.push_subscriptions s where s.worker_id = l.worker_id)
  ), claimed as (
    insert into public.clock_reminders (log_id, hours)
    select d.id, d.hours from due d
    on conflict do nothing
    returning clock_reminders.log_id, clock_reminders.hours
  )
  select d.id, d.hours, d.clock_in_at, s.endpoint, s.p256dh, s.auth, s.language
  from claimed c
  join due d on d.id = c.log_id
  join public.push_subscriptions s on s.worker_id = d.worker_id
$$;

create view public.still_clocked_in with (security_invoker = true) as
select l.id as log_id, l.worker_id, w.worker_code, w.full_name as worker_name, l.attendance_date, l.clock_in_at,
  p.name as package_name, s.name as sub_package_name,
  (select max(r.sent_at) from public.clock_reminders r where r.log_id = l.id) as reminded_at
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id
where l.clock_out_at is null and not l.missed_clock_out and l.clock_in_at <= now() - interval '12 hours';

-- ---------------------------------------------------------------------- access

revoke execute on function public.check_new_leave(), public.decide_leave(uuid, boolean, text),
  public.open_leave_photo(uuid), public.claim_clock_reminders() from public, anon, authenticated;
grant execute on function public.decide_leave(uuid, boolean, text), public.open_leave_photo(uuid) to authenticated;
grant execute on function public.claim_clock_reminders() to service_role;

alter table public.leave_requests enable row level security;
alter table public.leave_photo_views enable row level security;
alter table public.app_settings enable row level security;
alter table public.push_subscriptions enable row level security;
alter table public.clock_reminders enable row level security;
create policy "admins read leave" on public.leave_requests for select to authenticated using ((select public.is_admin()));
create policy "admins read leave photo views" on public.leave_photo_views for select to authenticated using ((select public.is_admin()));
create policy "admins read clock reminders" on public.clock_reminders for select to authenticated using ((select public.is_admin()));

revoke all on public.leave_requests, public.leave_photo_views, public.leave_report, public.app_settings,
  public.push_subscriptions, public.clock_reminders, public.still_clocked_in from anon, authenticated;
grant all on public.leave_requests, public.leave_photo_views, public.leave_report, public.app_settings,
  public.push_subscriptions, public.clock_reminders, public.still_clocked_in to service_role;
grant select on public.leave_requests, public.leave_photo_views, public.leave_report,
  public.clock_reminders, public.still_clocked_in to authenticated;
