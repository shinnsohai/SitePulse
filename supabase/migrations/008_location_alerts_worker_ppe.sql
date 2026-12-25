-- Location alerts: every clock-in or clock-out outside the geofence, on record
-- for good and waiting until an admin marks it seen. Also PPE that workers add.

alter table public.attendance_logs
  add column clock_in_location_seen_at timestamptz,
  add column clock_out_location_seen_at timestamptz;
create index attendance_logs_in_outside_idx on public.attendance_logs (clock_in_at desc)
  where not clock_in_within_fence;
create index attendance_logs_out_outside_idx on public.attendance_logs (clock_out_at desc)
  where not clock_out_within_fence;

create view public.location_alerts with (security_invoker = true) as
select
  a.*,
  w.worker_code,
  w.full_name as worker_name,
  p.name as package_name,
  s.name as sub_package_name
from (
  select id as log_id, 'in' as side, worker_id, package_id, sub_package_id, attendance_date,
    clock_in_at as at, clock_in_lat as lat, clock_in_lng as lng,
    clock_in_distance_m as distance_m, clock_in_location_seen_at as seen_at
  from public.attendance_logs where not clock_in_within_fence
  union all
  select id, 'out', worker_id, package_id, sub_package_id, attendance_date,
    clock_out_at, clock_out_lat, clock_out_lng,
    clock_out_distance_m, clock_out_location_seen_at
  from public.attendance_logs where not clock_out_within_fence
) a
join public.workers w on w.id = a.worker_id
join public.packages p on p.id = a.package_id
join public.sub_packages s on s.id = a.sub_package_id;
revoke all on public.location_alerts from anon, authenticated;
grant all on public.location_alerts to service_role;
grant select on public.location_alerts to authenticated;

-- The only part of a record that an admin can change. The evidence stays read-only.
create policy "admins mark location alerts seen" on public.attendance_logs for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
grant update (clock_in_location_seen_at, clock_out_location_seen_at) on public.attendance_logs to authenticated;

alter table public.ppe_issues add column added_by_worker boolean not null default false;
-- Rebuilt to include the new column.
drop view public.ppe_report;
create view public.ppe_report with (security_invoker = true) as
select
  i.*,
  w.worker_code,
  w.full_name as worker_name,
  w.trade,
  w.is_active as worker_is_active,
  p.name as item_name,
  s.name as sub_item_name
from public.ppe_issues i
join public.workers w on w.id = i.worker_id
join public.ppe_items p on p.id = i.ppe_item_id
left join public.ppe_sub_items s on s.id = i.ppe_sub_item_id;
revoke all on public.ppe_report from anon, authenticated;
grant all on public.ppe_report to service_role;
grant select on public.ppe_report to authenticated;
