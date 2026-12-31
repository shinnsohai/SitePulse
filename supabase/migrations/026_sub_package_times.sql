-- Start and end times for a sub-package that differs from its package.
-- Safe to run while the earlier version of the app is still live. No hours change until an admin sets some.

-- The hours of a sub-package from a day on, until a later row takes over. Without a row it follows its package.
create table public.sub_package_times (
  sub_package_id uuid not null references public.sub_packages (id) on delete cascade,
  from_date date not null,
  -- All empty: it follows the package (again) from this day.
  day_start time,
  day_end time,
  night_start time,
  night_end time,
  primary key (sub_package_id, from_date),
  check (num_nonnulls(day_start, day_end, night_start, night_end) in (0, 4)),
  check (day_start <> day_end and night_start <> night_end)
);

alter table public.sub_package_times enable row level security;
create policy "admins read" on public.sub_package_times for select to authenticated using ((select public.is_admin()));
revoke all on public.sub_package_times from anon, authenticated;
grant all on public.sub_package_times to service_role;
grant select on public.sub_package_times to authenticated;
create trigger a_keep_shared_lists before insert or update or delete on public.sub_package_times
  for each statement execute function public.keep_shared_lists();

-- Without times it follows its package from that day on.
create function public.set_sub_package_times(
  p_sub_package uuid, p_from date, p_day_start time default null, p_day_end time default null, p_night_start time default null, p_night_end time default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c_fields constant text[] := array['day_start', 'day_end', 'night_start', 'night_end', 'later_rules'];
  c_package constant text := 'As the package';
  v_about text;
  v_before jsonb;
  v_later jsonb;
  v_changes jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  select concat_ws(', ', p.name, s.name) into v_about
  from public.sub_packages s join public.packages p on p.id = s.package_id where s.id = p_sub_package;
  if v_about is null then
    raise exception 'This sub-package is not in the list any more. Refresh the page.';
  end if;

  -- For the logs, before anything changes.
  select to_jsonb(t) into v_before from public.sub_package_times t
  where t.sub_package_id = p_sub_package and t.from_date <= p_from order by t.from_date desc limit 1;
  select jsonb_agg(t.from_date order by t.from_date) into v_later from public.sub_package_times t
  where t.sub_package_id = p_sub_package and t.from_date > p_from;
  v_changes := public.log_diff(
    jsonb_build_object('day_start', coalesce(v_before ->> 'day_start', c_package), 'day_end', coalesce(v_before ->> 'day_end', c_package),
      'night_start', coalesce(v_before ->> 'night_start', c_package), 'night_end', coalesce(v_before ->> 'night_end', c_package), 'later_rules', v_later),
    jsonb_build_object('day_start', coalesce(p_day_start::text, c_package), 'day_end', coalesce(p_day_end::text, c_package),
      'night_start', coalesce(p_night_start::text, c_package), 'night_end', coalesce(p_night_end::text, c_package)), c_fields);

  delete from public.sub_package_times where sub_package_id = p_sub_package and from_date >= p_from;
  insert into public.sub_package_times (sub_package_id, from_date, day_start, day_end, night_start, night_end)
  values (p_sub_package, p_from, p_day_start, p_day_end, p_night_start, p_night_end);

  if v_changes <> '[]' then
    perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'sub_package.hours',
      jsonb_build_array(jsonb_build_object('about', v_about, 'days', jsonb_build_array(p_from), 'changes', v_changes)), null);
  end if;
end $$;
revoke all on function public.set_sub_package_times(uuid, date, time, time, time, time) from public, anon, authenticated;
grant execute on function public.set_sub_package_times(uuid, date, time, time, time, time) to authenticated;

-- ------------------------------------------------------------------- the hours

-- As before, with the hours of the sub-package where it has its own.
create or replace view public.timecard_records with (security_invoker = true) as
with timed as (
  select l.id, l.worker_id, l.attendance_date, l.shift, l.package_id, p.code as package_code,
    l.clock_in_at, l.clock_out_at, l.missed_clock_out,
    date_trunc('minute', l.clock_in_at) as in_at,
    date_trunc('minute', l.clock_out_at) as out_at,
    case when l.shift = 'Night'
      -- A night that starts after midnight starts on the day after its date.
      then (l.attendance_date + t.night_start + case when t.night_start < '06:00' then interval '1 day' else interval '0' end)
      else (l.attendance_date + t.day_start)
    end at time zone 'Asia/Singapore' as starts_at,
    -- Only the first record of a shift can be late. The next one is a change of package or a return.
    row_number() over (partition by l.worker_id, l.attendance_date, l.shift order by l.clock_in_at, l.id) = 1 as is_first,
    -- Only the last one ends the shift. A finish before it is a change of package or a break.
    row_number() over (partition by l.worker_id, l.attendance_date, l.shift order by l.clock_in_at desc, l.id desc) = 1 as is_last,
    -- A worker's own rule, else the one for everyone.
    coalesce(
      (select r.minutes from public.clock_out_rules r where r.worker_id = l.worker_id and r.from_date <= l.attendance_date order by r.from_date desc limit 1),
      (select r.minutes from public.clock_out_rules r where r.worker_id is null and r.from_date <= l.attendance_date order by r.from_date desc limit 1),
      0
    ) as early_out,
    d.accepted, d.reason as late_reason, d.decided_by_name as late_decided_by
  from public.attendance_logs l
  join public.packages p on p.id = l.package_id
  cross join lateral (
    select x.day_start, x.night_start from public.package_times x
    where x.package_id = l.package_id and x.from_date <= l.attendance_date
    order by x.from_date desc limit 1
  ) usual
  left join lateral (
    select x.day_start, x.night_start from public.sub_package_times x
    where x.sub_package_id = l.sub_package_id and x.from_date <= l.attendance_date
    order by x.from_date desc limit 1
  ) own on true
  -- The sub-package's own hours, else those of its package.
  cross join lateral (
    select coalesce(own.day_start, usual.day_start) as day_start, coalesce(own.night_start, usual.night_start) as night_start
  ) t
  left join public.late_decisions d on d.log_id = l.id and d.clock_in_at = l.clock_in_at
), shifts as (
  -- A shift starts when its first place of work does. Moving to one that starts later takes nothing off.
  select *, first_value(starts_at) over (partition by worker_id, attendance_date, shift order by clock_in_at, id) as shift_starts_at
  from timed
), counted as (
  select *,
    is_first and in_at > starts_at as is_late,
    case when is_first and accepted then starts_at else greatest(in_at, shift_starts_at) end as counts_from,
    case when is_last
      then greatest(out_at, date_bin('30 minutes', out_at + make_interval(mins => early_out), '2000-01-01 00:00+00'))
      else out_at end as counts_until
  from shifts
)
select id, worker_id, attendance_date, shift, package_id, package_code, clock_in_at, clock_out_at, missed_clock_out,
  starts_at, counts_from, is_late,
  case when is_late then (extract(epoch from in_at - starts_at) / 60)::int end as late_minutes,
  accepted as late_accepted, late_reason, late_decided_by,
  greatest(extract(epoch from counts_until - counts_from) / 3600, 0)::numeric as counted_hours,
  counts_until
from counted;
