-- Each clocking keeps the enrolled face it was compared with, so the evidence
-- stays the same after the worker enrols again.

alter table public.attendance_logs
  add column clock_in_reference_url text,
  add column clock_out_reference_url text;

-- Older records: only where the current face was already enrolled at the time.
update public.attendance_logs l
set clock_in_reference_url = case when w.enrolled_at <= l.clock_in_at then w.face_reference_url end,
    clock_out_reference_url = case when w.enrolled_at <= l.clock_out_at then w.face_reference_url end
from public.workers w
where w.id = l.worker_id;

create index attendance_logs_in_reference_idx on public.attendance_logs (clock_in_reference_url);
create index attendance_logs_out_reference_idx on public.attendance_logs (clock_out_reference_url);

-- Rebuilt to pick up the new columns. The worker's current photo is left out,
-- because it may not be the face a record was checked against.
drop view public.attendance_report;
create view public.attendance_report with (security_invoker = true) as
select
  l.*,
  w.worker_code,
  w.full_name as worker_name,
  w.trade,
  p.code as package_code,
  p.name as package_name,
  p.geofence_radius_m,
  s.code as sub_package_code,
  s.name as sub_package_name
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id;

revoke all on public.attendance_report from anon, authenticated;
grant all on public.attendance_report to service_role;
grant select on public.attendance_report to authenticated;
