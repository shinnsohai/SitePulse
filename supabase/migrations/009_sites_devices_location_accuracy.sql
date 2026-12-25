-- Site > Package > Sub-package, GPS accuracy, and which device each clocking came from.
-- Safe to run while the earlier version of the app is still live.

-- ------------------------------------------- site > package > sub-package

-- Empty until an admin picks one, since the right site cannot be guessed.
alter table public.packages
  add column site text references public.sites (name) on update cascade on delete restrict;
create index packages_site_idx on public.packages (site);

alter table public.workers add column sub_packages uuid[] not null default '{}';
grant select (sub_packages), insert (sub_packages), update (sub_packages) on public.workers to authenticated;

create or replace function public.check_worker_lists() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.sites) v where not exists (select 1 from public.sites s where s.name = v))
    or exists (select 1 from unnest(new.permits) v where not exists (select 1 from public.permits p where p.name = v))
    or exists (select 1 from unnest(new.packages) v where not exists (select 1 from public.packages p where p.code = v))
    or exists (select 1 from unnest(new.sub_packages) v where not exists (select 1 from public.sub_packages s where s.id = v))
  then
    raise exception 'A site, permit or package is not in the list' using errcode = '23503';
  end if;
  -- Leaving a package also leaves its sub-packages.
  new.sub_packages := coalesce((
    select array_agg(s.id order by s.code)
    from public.sub_packages s join public.packages p on p.id = s.package_id
    where s.id = any (new.sub_packages) and p.code = any (new.packages)
  ), '{}');
  return new;
end $$;
drop trigger check_worker_lists on public.workers;
create trigger check_worker_lists before insert or update of sites, permits, packages, sub_packages on public.workers
  for each row execute function public.check_worker_lists();

create function public.keep_worker_sub_packages() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from public.workers where sub_packages @> array[old.id]) then
    raise exception '% is in use', old.name using errcode = '23503';
  end if;
  return old;
end $$;
create trigger delete_worker_sub_package before delete on public.sub_packages
  for each row execute function public.keep_worker_sub_packages();

-- ----------------------------------------------- on each attendance record

alter table public.attendance_logs
  -- Set at clock-in when the worker has packages and this is not one of them.
  add column package_unassigned boolean not null default false,
  -- Radius in metres the phone gave for its own position.
  add column clock_in_accuracy_m double precision,
  add column clock_out_accuracy_m double precision,
  -- True when GPS could not tell inside from outside. "Within fence" is then true, so it is not counted as outside.
  add column clock_in_location_uncertain boolean not null default false,
  add column clock_out_location_uncertain boolean not null default false;

-- ----------------------------------------------------------------- devices

-- The browsers each worker has used. device_id is a random ID kept in the browser.
create table public.worker_devices (
  worker_id uuid not null references public.workers (id) on delete cascade,
  device_id uuid not null,
  label text not null,
  first_seen_at timestamptz not null default now(),
  last_seen_at timestamptz not null default now(),
  primary key (worker_id, device_id)
);
create index worker_devices_device_idx on public.worker_devices (device_id, last_seen_at desc);
create index worker_devices_last_seen_idx on public.worker_devices (last_seen_at);

-- Kept apart from attendance_logs, so these can be deleted while the record stays.
create table public.clock_devices (
  log_id uuid not null references public.attendance_logs (id) on delete cascade,
  side text not null check (side in ('in', 'out')),
  device_id uuid not null,
  device_type text not null,
  browser text not null,
  screen text,
  ip text,
  -- The worker had clocked before, but never from this device.
  is_new boolean not null default false,
  created_at timestamptz not null default now(),
  primary key (log_id, side)
);
create index clock_devices_created_idx on public.clock_devices (created_at);

create function public.mark_new_clock_device() returns trigger
language plpgsql set search_path = '' as $$
declare
  earlier uuid[] := array(
    select d.device_id
    from public.clock_devices d join public.attendance_logs l on l.id = d.log_id
    where l.worker_id = (select worker_id from public.attendance_logs where id = new.log_id)
  );
begin
  new.is_new := cardinality(earlier) > 0 and new.device_id <> all (earlier);
  return new;
end $$;
create trigger mark_new_clock_device before insert on public.clock_devices
  for each row execute function public.mark_new_clock_device();

create table public.device_alerts (
  id uuid primary key default gen_random_uuid(),
  -- new: a phone this worker had not used. shared: a phone another worker used in the last 30 days.
  kind text not null check (kind in ('new', 'shared')),
  worker_id uuid not null references public.workers (id) on delete cascade,
  other_worker_id uuid references public.workers (id) on delete cascade,
  device_id uuid not null,
  label text not null,
  at timestamptz not null default now(),
  seen_at timestamptz,
  check ((kind = 'shared') = (other_worker_id is not null))
);
create index device_alerts_at_idx on public.device_alerts (at desc);
create index device_alerts_device_idx on public.device_alerts (device_id);

-- Called at each sign-in and clocking. Also deletes device details older than 12 months.
create function public.record_device(p_worker_id uuid, p_device_id uuid, p_label text)
returns void
language plpgsql set search_path = '' as $$
declare
  is_first boolean;
  is_known boolean;
  is_shared boolean;
begin
  delete from public.clock_devices where created_at < now() - interval '12 months';
  delete from public.worker_devices where last_seen_at < now() - interval '12 months';
  delete from public.device_alerts where at < now() - interval '12 months';

  -- One at a time for each device, so two quick calls cannot both raise an alert.
  perform pg_advisory_xact_lock(hashtextextended(p_device_id::text, 0));
  is_first := not exists (select 1 from public.worker_devices where worker_id = p_worker_id);
  is_known := exists (select 1 from public.worker_devices where worker_id = p_worker_id and device_id = p_device_id);
  is_shared := exists (
    select 1 from public.worker_devices
    where device_id = p_device_id and worker_id <> p_worker_id and last_seen_at > now() - interval '30 days'
  );

  insert into public.worker_devices (worker_id, device_id, label) values (p_worker_id, p_device_id, p_label)
  on conflict (worker_id, device_id) do update set last_seen_at = now(), label = excluded.label;

  -- At most one a day for each pair, whichever of them signs in.
  insert into public.device_alerts (kind, worker_id, other_worker_id, device_id, label)
  select 'shared', p_worker_id, d.worker_id, p_device_id, p_label
  from public.worker_devices d
  where d.device_id = p_device_id and d.worker_id <> p_worker_id and d.last_seen_at > now() - interval '30 days'
    and not exists (
      select 1 from public.device_alerts a
      where a.kind = 'shared' and a.device_id = p_device_id
        and least(a.worker_id, a.other_worker_id) = least(p_worker_id, d.worker_id)
        and greatest(a.worker_id, a.other_worker_id) = greatest(p_worker_id, d.worker_id)
        and (a.at at time zone 'Asia/Singapore')::date = (now() at time zone 'Asia/Singapore')::date
    );

  if not is_first and not is_known and not is_shared then
    insert into public.device_alerts (kind, worker_id, device_id, label) values ('new', p_worker_id, p_device_id, p_label);
  end if;
end $$;
revoke execute on function public.record_device(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.record_device(uuid, uuid, text) to service_role;
revoke execute on function public.keep_worker_sub_packages(), public.mark_new_clock_device() from public, anon, authenticated;

create view public.device_alerts_report with (security_invoker = true) as
select
  a.*,
  w.worker_code,
  w.full_name as worker_name,
  o.worker_code as other_worker_code,
  o.full_name as other_worker_name
from public.device_alerts a
join public.workers w on w.id = a.worker_id
left join public.workers o on o.id = a.other_worker_id;

alter table public.worker_devices enable row level security;
alter table public.clock_devices enable row level security;
alter table public.device_alerts enable row level security;
create policy "admins read worker devices" on public.worker_devices for select to authenticated
  using ((select public.is_admin()));
create policy "admins read clock devices" on public.clock_devices for select to authenticated
  using ((select public.is_admin()));
create policy "admins read device alerts" on public.device_alerts for select to authenticated
  using ((select public.is_admin()));
create policy "admins mark device alerts seen" on public.device_alerts for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.worker_devices, public.clock_devices, public.device_alerts, public.device_alerts_report
  from anon, authenticated;
grant all on public.worker_devices, public.clock_devices, public.device_alerts, public.device_alerts_report to service_role;
grant select on public.worker_devices, public.clock_devices, public.device_alerts, public.device_alerts_report to authenticated;
grant update (seen_at) on public.device_alerts to authenticated;

-- ------------------------------------------------- views with the new parts

drop view public.attendance_report;
create view public.attendance_report with (security_invoker = true) as
select
  l.*,
  w.worker_code,
  w.full_name as worker_name,
  p.site,
  p.code as package_code,
  p.name as package_name,
  p.site_lat,
  p.site_lng,
  p.geofence_radius_m,
  s.code as sub_package_code,
  s.name as sub_package_name,
  to_jsonb(di) as clock_in_device,
  to_jsonb(dout) as clock_out_device
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id
left join public.clock_devices di on di.log_id = l.id and di.side = 'in'
left join public.clock_devices dout on dout.log_id = l.id and dout.side = 'out';
revoke all on public.attendance_report from anon, authenticated;
grant all on public.attendance_report to service_role;
grant select on public.attendance_report to authenticated;

drop view public.location_alerts;
create view public.location_alerts with (security_invoker = true) as
select
  a.*,
  w.worker_code,
  w.full_name as worker_name,
  p.site,
  p.name as package_name,
  p.site_lat,
  p.site_lng,
  p.geofence_radius_m,
  s.name as sub_package_name
from (
  select id as log_id, 'in' as side, worker_id, package_id, sub_package_id, attendance_date,
    clock_in_at as at, clock_in_lat as lat, clock_in_lng as lng, clock_in_accuracy_m as accuracy_m,
    clock_in_distance_m as distance_m, clock_in_location_seen_at as seen_at
  from public.attendance_logs where not clock_in_within_fence
  union all
  select id, 'out', worker_id, package_id, sub_package_id, attendance_date,
    clock_out_at, clock_out_lat, clock_out_lng, clock_out_accuracy_m,
    clock_out_distance_m, clock_out_location_seen_at
  from public.attendance_logs where not clock_out_within_fence
) a
join public.workers w on w.id = a.worker_id
join public.packages p on p.id = a.package_id
join public.sub_packages s on s.id = a.sub_package_id;
revoke all on public.location_alerts from anon, authenticated;
grant all on public.location_alerts to service_role;
grant select on public.location_alerts to authenticated;
