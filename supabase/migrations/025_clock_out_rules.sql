-- Rules for clocking out a little early: for everyone, and for chosen workers.
-- Safe to run while the earlier version of the app is still live. No hours change until an admin sets a rule.

-- Up to so many minutes before a full or half hour, a clock-out counts as that time. With 10,
-- 21:50 counts as 22:00 and 21:49 stays 21:49. A rule holds from a day on, until a later row takes over.
create table public.clock_out_rules (
  id uuid primary key default gen_random_uuid(),
  -- Empty: the rule for everyone without one of their own.
  worker_id uuid references public.workers (id) on delete cascade,
  from_date date not null,
  -- Empty: this worker follows the rule for everyone (again) from this day.
  minutes int check (minutes between 0 and 29),
  check (worker_id is not null or minutes is not null),
  unique nulls not distinct (worker_id, from_date)
);
insert into public.clock_out_rules (from_date, minutes) values ('2000-01-01', 0);

alter table public.clock_out_rules enable row level security;
create policy "admins read" on public.clock_out_rules for select to authenticated using ((select public.is_admin()));
create policy "own companies only" on public.clock_out_rules as restrictive for all to authenticated
  using (worker_id is null or (select public.sees_all_companies()) or worker_id in (select id from public.workers))
  with check (worker_id is null or (select public.sees_all_companies()) or worker_id in (select id from public.workers));
revoke all on public.clock_out_rules from anon, authenticated;
grant all on public.clock_out_rules to service_role;
grant select on public.clock_out_rules to authenticated;
create trigger a_own_companies_only before insert or update or delete on public.clock_out_rules
  for each row execute function public.own_companies_only('worker_id');

-- p_workers empty (null): the rule for everyone. p_minutes empty (null): these workers follow that one.
create function public.set_clock_out_rule(p_workers uuid[], p_from date, p_minutes int) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_items jsonb;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  if p_from < public.timecard_start() then
    raise exception 'Choose a day after timecards started.';
  end if;
  if p_workers is null and not public.sees_all_companies() then
    raise exception 'Only an admin who looks after all companies can change this.';
  end if;
  if p_workers is null and p_minutes is null then
    raise exception 'Enter the minutes.';
  end if;
  if cardinality(p_workers) = 0 then
    raise exception 'Tick at least one worker.';
  end if;
  if exists (select 1 from unnest(p_workers) t (id) where not exists (select 1 from public.workers w where w.id = t.id)) then
    raise exception 'A worker is not in the list any more. Refresh the page.';
  end if;

  -- For the logs, before anything changes. Those who already have exactly this rule are left out.
  select jsonb_agg(item order by code) into v_items from (
    select w.worker_code as code, jsonb_strip_nulls(jsonb_build_object(
        'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'about', case when w.id is null then 'Everyone' end,
        'days', jsonb_build_array(p_from)
      )) || jsonb_build_object('changes', public.log_diff(
        jsonb_build_object('early_out', coalesce(before.minutes || ' minutes', 'As everyone'), 'later_rules', later.days),
        jsonb_build_object('early_out', coalesce(p_minutes || ' minutes', 'As everyone')), array['early_out', 'later_rules'])) as item
    from (select null::uuid as id where p_workers is null union select unnest(p_workers)) t
    left join public.workers w on w.id = t.id
    left join lateral (
      select r.minutes from public.clock_out_rules r
      where r.worker_id is not distinct from t.id and r.from_date <= p_from order by r.from_date desc limit 1
    ) before on true
    cross join lateral (
      select jsonb_agg(r.from_date order by r.from_date) as days from public.clock_out_rules r
      where r.worker_id is not distinct from t.id and r.from_date > p_from
    ) later
  ) found where item -> 'changes' <> '[]';

  delete from public.clock_out_rules
  where (case when p_workers is null then worker_id is null else worker_id = any (p_workers) end)
    and from_date >= p_from and from_date > '2000-01-01';
  insert into public.clock_out_rules (worker_id, from_date, minutes)
  select id, p_from, p_minutes from (select null::uuid as id where p_workers is null union select unnest(p_workers)) t;

  if v_items is not null then
    perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'clock_out_rule.changed', v_items, null);
  end if;
end $$;
revoke all on function public.set_clock_out_rule(uuid[], date, int) from public, anon, authenticated;
grant execute on function public.set_clock_out_rule(uuid[], date, int) to authenticated;

-- ------------------------------------------------------------------- the hours

-- As before, with counts_until: the time a record counts to.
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
  ) t
  left join public.late_decisions d on d.log_id = l.id and d.clock_in_at = l.clock_in_at
), counted as (
  select *,
    is_first and in_at > starts_at as is_late,
    case when in_at <= starts_at or (is_first and accepted) then starts_at else in_at end as counts_from,
    case when is_last
      then greatest(out_at, date_bin('30 minutes', out_at + make_interval(mins => early_out), '2000-01-01 00:00+00'))
      else out_at end as counts_until
  from timed
)
select id, worker_id, attendance_date, shift, package_id, package_code, clock_in_at, clock_out_at, missed_clock_out,
  starts_at, counts_from, is_late,
  case when is_late then (extract(epoch from in_at - starts_at) / 60)::int end as late_minutes,
  accepted as late_accepted, late_reason, late_decided_by,
  greatest(extract(epoch from counts_until - counts_from) / 3600, 0)::numeric as counted_hours,
  counts_until
from counted;

-- The timecards show it too. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.timecard_days(date, date, uuid)'::regprocedure);
  v_new text := replace(v_old, '''counts_from'', r.counts_from,', '''counts_from'', r.counts_from, ''counts_until'', r.counts_until,');
begin
  if v_new = v_old then raise exception 'timecard_days has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;
