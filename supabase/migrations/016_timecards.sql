-- Timecards: hours for each day, signed by the worker and approved by an admin.
-- Safe to run while the earlier version of the app is still live.
--
-- Hours are worked out here and nowhere else, so that what a worker signs, what an admin
-- approves and what is exported are the same. Messages raised here are shown to people as
-- they are (error code P0001).

-- Nothing before this day can be signed, adjusted or approved.
create function public.timecard_start() returns date
language sql immutable set search_path = '' as $$ select date '2027-01-01' $$;

create function public.sg_today() returns date
language sql stable set search_path = '' as $$ select (now() at time zone 'Asia/Singapore')::date $$;

-- ------------------------------------------------------------- hours and rules

-- The hours of a package from a day on, until a later row takes over. Changing them does
-- not touch the days before.
create table public.package_times (
  package_id uuid not null references public.packages (id) on delete cascade,
  from_date date not null,
  day_start time not null default '08:00',
  day_end time not null default '20:00',
  night_start time not null default '20:00',
  night_end time not null default '08:00',
  primary key (package_id, from_date),
  check (day_start <> day_end and night_start <> night_end)
);
insert into public.package_times (package_id, from_date) select id, '2000-01-01' from public.packages;

create function public.add_package_times() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  insert into public.package_times (package_id, from_date) values (new.id, '2000-01-01');
  return null;
end $$;
create trigger add_package_times after insert on public.packages
  for each row execute function public.add_package_times();

create function public.set_package_times(
  p_package uuid, p_from date, p_day_start time, p_day_end time, p_night_start time, p_night_end time
) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  delete from public.package_times where package_id = p_package and from_date >= p_from and from_date > '2000-01-01';
  insert into public.package_times (package_id, from_date, day_start, day_end, night_start, night_end)
  values (p_package, p_from, p_day_start, p_day_end, p_night_start, p_night_end)
  on conflict (package_id, from_date) do update set day_start = excluded.day_start, day_end = excluded.day_end,
    night_start = excluded.night_start, night_end = excluded.night_end;
end $$;

-- The meal break, from a day on. It is taken off once when the day's hours are over meal_over.
create table public.meal_breaks (
  from_date date primary key,
  break_hours numeric(3, 2) not null check (break_hours between 0 and 4),
  meal_over numeric(4, 2) not null check (meal_over between 0 and 24),
  check (break_hours <= meal_over)
);
insert into public.meal_breaks values ('2000-01-01', 1, 6);

create function public.set_meal_break(p_from date, p_hours numeric, p_over numeric) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  delete from public.meal_breaks where from_date >= p_from and from_date > '2000-01-01';
  insert into public.meal_breaks (from_date, break_hours, meal_over) values (p_from, p_hours, p_over)
  on conflict (from_date) do update set break_hours = excluded.break_hours, meal_over = excluded.meal_over;
end $$;

create table public.public_holidays (
  day date primary key,
  name text not null check (btrim(name) <> '' and length(name) <= 80)
);
-- As published by the Ministry of Manpower on 18 June 2026.
insert into public.public_holidays values
  ('2027-01-01', 'New Year''s Day'),
  ('2027-02-06', 'Chinese New Year'),
  ('2027-02-07', 'Chinese New Year'),
  ('2027-02-08', 'Chinese New Year (in lieu)'),
  ('2027-03-10', 'Hari Raya Puasa'),
  ('2027-03-26', 'Good Friday'),
  ('2027-05-01', 'Labour Day'),
  ('2027-05-17', 'Hari Raya Haji'),
  ('2027-05-20', 'Vesak Day'),
  ('2027-08-09', 'National Day'),
  ('2027-10-28', 'Deepavali'),
  ('2027-12-25', 'Christmas Day');

-- ------------------------------------------------- decisions, signs, approvals

-- An admin's answer to a late clock-in. It holds only for the clock-in it was given for.
create table public.late_decisions (
  log_id uuid primary key references public.attendance_logs (id) on delete cascade,
  clock_in_at timestamptz not null,
  accepted boolean not null,
  reason text check (length(reason) <= 300),
  decided_by uuid references public.profiles (id) on delete set null,
  decided_by_name text,
  decided_at timestamptz not null default now(),
  check (not accepted or btrim(reason) <> '')
);
create index late_decisions_by_idx on public.late_decisions (decided_by);

-- "Other": hours added or taken off by an admin. The newest row of a day counts.
create table public.timecard_adjustments (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null,
  hours numeric(4, 2) not null check (hours between -24 and 24),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 300),
  created_by uuid references public.profiles (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default clock_timestamp()
);
create index timecard_adjustments_day_idx on public.timecard_adjustments (worker_id, day, created_at desc);
create index timecard_adjustments_by_idx on public.timecard_adjustments (created_by);

-- One signing of one day, with the hours as they were then. Rows are never changed: when the
-- hours change, the newest row no longer matches them and the day waits to be signed again.
create table public.timecard_signs (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null,
  nt numeric(4, 2) not null,
  ot numeric(4, 2) not null,
  bonus numeric(4, 2) not null,
  other numeric(4, 2) not null,
  packages text not null,
  -- Identifies exactly what was signed. See timecard_days.
  content text not null,
  -- Not "restrict": deleting a worker removes both, while a used drawing alone cannot go.
  signature_id uuid not null references public.signatures (id),
  -- Only when an admin signed because the worker did not.
  on_behalf_by uuid references public.profiles (id) on delete set null,
  on_behalf_name text,
  reason text check (length(reason) <= 300),
  signed_at timestamptz not null default clock_timestamp(),
  check ((on_behalf_name is null) = (reason is null))
);
create index timecard_signs_day_idx on public.timecard_signs (worker_id, day, signed_at desc);
create index timecard_signs_signature_idx on public.timecard_signs (signature_id);
create index timecard_signs_by_idx on public.timecard_signs (on_behalf_by);

-- The worker's sign under a whole month.
create table public.timecard_month_signs (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  nt numeric(6, 2) not null,
  ot numeric(6, 2) not null,
  bonus numeric(6, 2) not null,
  other numeric(6, 2) not null,
  content text not null,
  signature_id uuid not null references public.signatures (id),
  signed_at timestamptz not null default clock_timestamp()
);
create index timecard_month_signs_idx on public.timecard_month_signs (worker_id, month, signed_at desc);
create index timecard_month_signs_signature_idx on public.timecard_month_signs (signature_id);

-- An approved month keeps a copy of everything on the timecard, so that nothing can change it later.
create table public.timecard_approvals (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  card jsonb not null,
  admin_id uuid references public.profiles (id) on delete set null,
  admin_name text not null,
  signature_id uuid not null references public.signatures (id),
  approved_at timestamptz not null default clock_timestamp(),
  reopened_at timestamptz,
  reopened_by uuid references public.profiles (id) on delete set null,
  reopened_by_name text,
  reopen_reason text check (length(reopen_reason) <= 300),
  check ((reopened_at is null) = (reopen_reason is null))
);
create unique index timecard_approvals_one_idx on public.timecard_approvals (worker_id, month) where reopened_at is null;
create index timecard_approvals_signature_idx on public.timecard_approvals (signature_id);
create index timecard_approvals_admin_idx on public.timecard_approvals (admin_id);
create index timecard_approvals_reopened_idx on public.timecard_approvals (reopened_by);

-- ------------------------------------------------------------------- the hours

-- Each record with the time it counts from. Seconds are left out, as they are on screen.
create view public.timecard_records with (security_invoker = true) as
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
    case when in_at <= starts_at or (is_first and accepted) then starts_at else in_at end as counts_from
  from timed
)
select id, worker_id, attendance_date, shift, package_id, package_code, clock_in_at, clock_out_at, missed_clock_out,
  starts_at, counts_from, is_late,
  case when is_late then (extract(epoch from in_at - starts_at) / 60)::int end as late_minutes,
  accepted as late_accepted, late_reason, late_decided_by,
  greatest(extract(epoch from out_at - counts_from) / 3600, 0)::numeric as counted_hours
from counted;

create view public.late_clock_ins with (security_invoker = true) as
select r.*, w.worker_code, w.full_name as worker_name
from public.timecard_records r join public.workers w on w.id = r.worker_id
where r.is_late and r.late_accepted is null and r.attendance_date >= public.timecard_start()
  and not exists (
    select 1 from public.timecard_approvals a
    where a.worker_id = r.worker_id and a.month = date_trunc('month', r.attendance_date)::date and a.reopened_at is null
  );

-- Every day that has something on it, as it is now.
create function public.timecard_days(p_from date, p_to date, p_worker uuid default null)
returns table (
  worker_id uuid, day date,
  -- open: still clocked in. waiting: an admin must decide a correction. missed: no clock-out.
  -- leave: nothing to sign. unsigned and signed: hours that count.
  state text,
  nt numeric, ot numeric, bonus numeric, other numeric,
  packages text, records jsonb,
  other_reason text, other_by text, leave_kind text,
  content text,
  signature_id uuid, signed_at timestamptz, on_behalf_name text, on_behalf_reason text
)
language sql stable set search_path = '' as $$
  with recs as (
    select r.worker_id, r.attendance_date as day,
      sum(r.counted_hours) as hours,
      bool_or(r.clock_out_at is null and not r.missed_clock_out) as is_open,
      bool_or(r.clock_out_at is null and r.missed_clock_out) as is_missed,
      -- Each code once, in the order worked.
      (select string_agg(c.package_code, ' / ' order by c.first_in) from (
        select y.package_code, min(y.clock_in_at) as first_in from public.timecard_records y
        where y.worker_id = r.worker_id and y.attendance_date = r.attendance_date group by y.package_code
      ) c) as packages,
      string_agg(distinct r.package_id::text, ',') as package_ids,
      jsonb_agg(jsonb_build_object(
        'id', r.id, 'shift', r.shift, 'package', r.package_code, 'in', r.clock_in_at, 'out', r.clock_out_at,
        'counts_from', r.counts_from, 'late_minutes', r.late_minutes, 'late_accepted', r.late_accepted,
        'late_reason', r.late_reason, 'late_decided_by', r.late_decided_by
      ) order by r.clock_in_at) as records
    from public.timecard_records r
    where r.attendance_date between p_from and p_to and (p_worker is null or r.worker_id = p_worker)
    group by r.worker_id, r.attendance_date
  ), adjusted as (
    select distinct on (a.worker_id, a.day) a.*
    from public.timecard_adjustments a
    where a.day between p_from and p_to and (p_worker is null or a.worker_id = p_worker)
    order by a.worker_id, a.day, a.created_at desc
  ), away as (
    select distinct on (l.worker_id, d.day) l.worker_id, d.day::date as day, l.kind
    from public.leave_requests l
    cross join lateral generate_series(greatest(l.from_date, p_from), least(l.to_date, p_to), interval '1 day') d (day)
    where l.status = 'Approved' and l.from_date <= p_to and l.to_date >= p_from and (p_worker is null or l.worker_id = p_worker)
    order by l.worker_id, d.day, l.created_at
  ), signs as (
    select distinct on (s.worker_id, s.day) s.*
    from public.timecard_signs s
    where s.day between p_from and p_to and (p_worker is null or s.worker_id = p_worker)
    order by s.worker_id, s.day, s.signed_at desc
  ), days as (
    select worker_id, day,
      recs.records is not null as has_records, coalesce(recs.is_open, false) as is_open, coalesce(recs.is_missed, false) as is_missed,
      recs.packages, recs.package_ids, recs.records, away.kind,
      nullif(adjusted.hours, 0) as other, case when adjusted.hours <> 0 then adjusted.reason end as other_reason,
      case when adjusted.hours <> 0 then adjusted.created_by_name end as other_by,
      case when adjusted.hours <> 0 then adjusted.id end as adjustment_id,
      floor(2 * (recs.hours - case when recs.hours > m.meal_over then m.break_hours else 0 end)) / 2 as total
    from recs
    full join adjusted using (worker_id, day)
    full join away using (worker_id, day)
    cross join lateral (select * from public.meal_breaks b where b.from_date <= day order by b.from_date desc limit 1) m
  ), split as (
    select d.*,
      case when has_records and not is_open and not is_missed then least(total, 8) end as nt,
      case when has_records and not is_open and not is_missed then least(greatest(total - 8, 0), 2) end as ot,
      case when has_records and not is_open and not is_missed then greatest(total - 10, 0) end as bonus
    from days d
    where has_records or d.other is not null or d.kind is not null
  ), worded as (
    select x.*, concat_ws('|', coalesce(x.nt, 0)::numeric(4, 2), coalesce(x.ot, 0)::numeric(4, 2), coalesce(x.bonus, 0)::numeric(4, 2),
      coalesce(x.other, 0)::numeric(4, 2), coalesce(x.package_ids, '-'), coalesce(x.adjustment_id::text, '-')) as content
    from split x
  )
  select w.worker_id, w.day,
    case
      when w.is_open then 'open'
      when exists (
        select 1 from public.attendance_corrections c
        where c.worker_id = w.worker_id and c.attendance_date = w.day and c.status = 'Pending'
      ) then 'waiting'
      when w.is_missed then 'missed'
      when not w.has_records and w.other is null then 'leave'
      when s.content = w.content then 'signed'
      else 'unsigned'
    end,
    w.nt, w.ot, w.bonus, w.other, w.packages, coalesce(w.records, '[]'), w.other_reason, w.other_by, w.kind, w.content,
    s.signature_id, s.signed_at, s.on_behalf_name, s.reason
  from worded w
  left join signs s on s.worker_id = w.worker_id and s.day = w.day and s.content = w.content and not w.is_open and not w.is_missed
$$;

-- One row for each worker's month: active workers, and anyone with something on a day.
create function public.timecards(p_month date, p_worker uuid default null)
returns table (
  id uuid, worker_code text, worker_name text, trade text, fin text, wp_company text, payout_company text,
  nt numeric, ot numeric, bonus numeric, other numeric, days_recorded int,
  -- Days to sign, and days that need an admin first.
  unsigned int, blocked int, late int,
  -- before: signing had not started. empty: nothing to sign. running: the month has not ended.
  -- fix, days, worker, ready: what the month waits for. approved: locked.
  state text,
  content text,
  worker_signature_id uuid, worker_signed_at timestamptz,
  approval_id uuid, admin_name text, admin_signature_id uuid, approved_at timestamptz,
  days jsonb
)
language sql stable set search_path = '' as $$
  with month as (
    select date_trunc('month', p_month)::date as first, (date_trunc('month', p_month) + interval '1 month - 1 day')::date as last
  ), per_worker as (
    select d.worker_id,
      coalesce(sum(d.nt), 0) as nt, coalesce(sum(d.ot), 0) as ot, coalesce(sum(d.bonus), 0) as bonus, coalesce(sum(d.other), 0) as other,
      count(*) filter (where d.nt is not null)::int as days_recorded,
      count(*) filter (where d.state = 'unsigned')::int as unsigned,
      count(*) filter (where d.state in ('open', 'waiting', 'missed'))::int as blocked,
      count(*) filter (where d.state <> 'leave')::int as to_count,
      (count(*) filter (where d.records @? '$[*] ? (@.late_minutes > 0 && @.late_accepted == null)'))::int as late,
      md5(string_agg(d.day || ' ' || d.content, ';' order by d.day)) as content,
      jsonb_agg(to_jsonb(d) - 'worker_id' order by d.day) as days
    from month, public.timecard_days(month.first, month.last, p_worker) d
    group by d.worker_id
  ), approved as (
    select a.* from public.timecard_approvals a, month
    where a.month = month.first and a.reopened_at is null and (p_worker is null or a.worker_id = p_worker)
  ), signed as (
    select distinct on (s.worker_id) s.* from public.timecard_month_signs s, month
    where s.month = month.first and (p_worker is null or s.worker_id = p_worker)
    order by s.worker_id, s.signed_at desc
  )
  -- Not approved: as it is now.
  select w.id, w.worker_code, w.full_name, w.trade, w.fin, w.named_employer, w.payout_company,
    coalesce(d.nt, 0), coalesce(d.ot, 0), coalesce(d.bonus, 0), coalesce(d.other, 0), coalesce(d.days_recorded, 0),
    coalesce(d.unsigned, 0), coalesce(d.blocked, 0), coalesce(d.late, 0),
    case
      when month.last < public.timecard_start() then 'before'
      when month.last >= public.sg_today() then 'running'
      when coalesce(d.to_count, 0) = 0 then 'empty'
      when d.blocked > 0 then 'fix'
      when d.unsigned > 0 then 'days'
      when s.content is distinct from d.content then 'worker'
      else 'ready'
    end,
    d.content,
    case when s.content = d.content then s.signature_id end, case when s.content = d.content then s.signed_at end,
    null::uuid, null::text, null::uuid, null::timestamptz,
    coalesce(d.days, '[]')
  from month, public.workers w
  left join per_worker d on d.worker_id = w.id
  left join signed s on s.worker_id = w.id
  where (p_worker is null or w.id = p_worker)
    and (w.is_active or d.worker_id is not null)
    and not exists (select 1 from approved a where a.worker_id = w.id)
  union all
  -- Approved: as it was then.
  select a.worker_id, w.worker_code, c.worker_name, c.trade, c.fin, c.wp_company, c.payout_company,
    c.nt, c.ot, c.bonus, c.other, c.days_recorded, 0, 0, 0, 'approved', c.content,
    c.worker_signature_id, c.worker_signed_at, a.id, a.admin_name, a.signature_id, a.approved_at, c.days
  from approved a
  join public.workers w on w.id = a.worker_id
  cross join lateral jsonb_to_record(a.card) c (
    worker_name text, trade text, fin text, wp_company text, payout_company text,
    nt numeric, ot numeric, bonus numeric, other numeric, days_recorded int, content text,
    worker_signature_id uuid, worker_signed_at timestamptz, days jsonb
  )
$$;

-- ------------------------------------------------------------------- the locks

-- Takes turns with everything else that touches this worker's month, and refuses once it is approved.
create function public.open_timecard(p_worker uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  perform pg_advisory_xact_lock(hashtextextended(p_worker || to_char(p_day, 'YYYYMM'), 16));
  if exists (
    select 1 from public.timecard_approvals a
    where a.worker_id = p_worker and a.month = date_trunc('month', p_day)::date and a.reopened_at is null
  ) then
    raise exception 'The timecard of this month is approved. A Super Admin must open it first.';
  end if;
end $$;

create function public.keep_approved_records() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if tg_op <> 'INSERT' then
    -- A worker who is being deleted takes their records along.
    if tg_op = 'DELETE' and not exists (select 1 from public.workers where id = old.worker_id) then
      return old;
    end if;
    perform public.open_timecard(old.worker_id, old.attendance_date);
    if tg_op = 'DELETE' then
      return old;
    end if;
  end if;
  perform public.open_timecard(new.worker_id, new.attendance_date);
  return new;
end $$;
create trigger keep_approved_records
  before insert or delete or update of worker_id, attendance_date, shift, package_id, clock_in_at, clock_out_at on public.attendance_logs
  for each row execute function public.keep_approved_records();

-- As before, but an admin's own correction may be for any day, and an approved month takes none.
alter table public.attendance_corrections add column by_admin boolean not null default false;
create or replace function public.check_new_correction() returns trigger
language plpgsql set search_path = '' as $$
declare
  l public.attendance_logs%rowtype;
begin
  if new.log_id is not null then
    select * into l from public.attendance_logs where id = new.log_id and worker_id = new.worker_id;
    if not found then
      raise exception 'This record no longer exists.';
    end if;
    if l.clock_out_at is null and not l.missed_clock_out then
      raise exception 'You are still clocked in. Clock out first.';
    end if;
    new.attendance_date := l.attendance_date;
    new.shift := l.shift;
    new.package_id := l.package_id;
    new.sub_package_id := l.sub_package_id;
    new.original_in_at := l.clock_in_at;
    new.original_out_at := l.clock_out_at;
    new.original_flag_reason := l.flag_reason;
  end if;
  new.adds_day := new.log_id is null;
  if not new.by_admin and new.attendance_date < (now() at time zone 'Asia/Singapore')::date - 14 then
    raise exception 'This day is more than 14 days ago. Ask your supervisor.';
  end if;
  if exists (
    select 1 from public.timecard_approvals a
    where a.worker_id = new.worker_id and a.month = date_trunc('month', new.attendance_date)::date and a.reopened_at is null
  ) then
    raise exception 'This month is already approved. Ask your supervisor.';
  end if;
  perform public.check_correction_times(new.worker_id, new.log_id, new.attendance_date, new.shift, new.asked_in_at, new.asked_out_at);
  return new;
end $$;

-- An admin puts the times of a record right without waiting for the worker to ask.
create function public.correct_times(p_log uuid, p_in timestamptz, p_out timestamptz, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.attendance_logs%rowtype;
  v_id uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why, so that the worker knows.';
  end if;
  select * into l from public.attendance_logs where id = p_log;
  if not found then
    raise exception 'This record no longer exists.';
  end if;
  if l.clock_out_at is null and not l.missed_clock_out then
    raise exception 'This worker is still clocked in.';
  end if;
  if exists (select 1 from public.attendance_corrections where log_id = p_log and status = 'Pending') then
    raise exception 'The worker has asked to correct this record. Decide that request first.';
  end if;
  perform public.open_timecard(l.worker_id, l.attendance_date);
  insert into public.attendance_corrections
    (worker_id, log_id, attendance_date, shift, package_id, sub_package_id, asked_in_at, asked_out_at, reason, by_admin)
  values (l.worker_id, l.id, l.attendance_date, l.shift, l.package_id, l.sub_package_id, p_in, p_out, btrim(p_reason), true)
  returning id into v_id;
  perform public.decide_correction(v_id, true, p_in, p_out, p_reason);
end $$;

-- ---------------------------------------------------------- what an admin decides

create function public.decide_late(p_log uuid, p_accept boolean, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r record;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can decide this.' using errcode = '42501';
  end if;
  if p_accept and coalesce(btrim(p_reason), '') = '' then
    raise exception 'Write the reason for accepting the late clock-in.';
  end if;
  select * into r from public.timecard_records where id = p_log;
  if not found or not r.is_late then
    raise exception 'This clock-in is not late any more. Refresh the page.';
  end if;
  perform public.open_timecard(r.worker_id, r.attendance_date);
  insert into public.late_decisions (log_id, clock_in_at, accepted, reason, decided_by, decided_by_name)
  values (p_log, r.clock_in_at, p_accept, nullif(btrim(p_reason), ''), auth.uid(), (select full_name from public.profiles where id = auth.uid()))
  on conflict (log_id) do update set clock_in_at = excluded.clock_in_at, accepted = excluded.accepted, reason = excluded.reason,
    decided_by = excluded.decided_by, decided_by_name = excluded.decided_by_name, decided_at = now();
end $$;

create function public.adjust_timecard(p_worker uuid, p_day date, p_hours numeric, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  if p_day < public.timecard_start() or p_day > public.sg_today() then
    raise exception 'Choose a day from 1 January 2027 up to today.';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Say why, so that the worker knows.';
  end if;
  perform public.open_timecard(p_worker, p_day);
  insert into public.timecard_adjustments (worker_id, day, hours, reason, created_by, created_by_name)
  values (p_worker, p_day, p_hours, btrim(p_reason), auth.uid(), (select full_name from public.profiles where id = auth.uid()));
end $$;

-- --------------------------------------------------------------------- signing

-- p_seen is what the person had on their screen: {"2027-01-04": "<content>", ...}.
create function public.add_timecard_signs(p_worker uuid, p_seen jsonb, p_signature uuid, p_admin uuid, p_admin_name text, p_reason text)
returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_first date;
  v_last date;
  v_month date;
  v_good int;
begin
  select min(key::date), max(key::date) into v_first, v_last from jsonb_each_text(p_seen);
  if v_first is null then
    raise exception 'Choose at least one day.';
  end if;
  if v_first < public.timecard_start() then
    raise exception 'Signing starts with January 2027.';
  end if;
  for v_month in select distinct date_trunc('month', key::date)::date from jsonb_each_text(p_seen) order by 1 loop
    perform public.open_timecard(p_worker, v_month);
  end loop;
  -- A day that is already signed as shown is a second tap, and needs nothing more.
  select count(*) into v_good
  from public.timecard_days(v_first, v_last, p_worker) d
  join jsonb_each_text(p_seen) s on s.key::date = d.day and s.value = d.content
  where d.state in ('unsigned', 'signed');
  if v_good <> (select count(*) from jsonb_each_text(p_seen)) then
    raise exception 'The hours have changed. Look at them again before you sign.';
  end if;
  insert into public.timecard_signs (worker_id, day, nt, ot, bonus, other, packages, content, signature_id, on_behalf_by, on_behalf_name, reason)
  select p_worker, d.day, coalesce(d.nt, 0), coalesce(d.ot, 0), coalesce(d.bonus, 0), coalesce(d.other, 0), coalesce(d.packages, ''), d.content,
    p_signature, p_admin, p_admin_name, p_reason
  from public.timecard_days(v_first, v_last, p_worker) d
  where d.state = 'unsigned' and p_seen ? d.day::text;
end $$;

-- For the server only, after it has checked who the worker is.
create function public.sign_timecard_days(p_worker uuid, p_seen jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_signature uuid := (select s.id from public.signatures s where s.worker_id = p_worker order by s.created_at desc limit 1);
begin
  if v_signature is null then
    raise exception 'Draw your e-sign first.';
  end if;
  perform public.add_timecard_signs(p_worker, p_seen, v_signature, null, null, null);
end $$;

create function public.sign_timecard_month(p_worker uuid, p_month date, p_seen text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_signature uuid := (select s.id from public.signatures s where s.worker_id = p_worker order by s.created_at desc limit 1);
  c record;
begin
  if v_signature is null then
    raise exception 'Draw your e-sign first.';
  end if;
  perform public.open_timecard(p_worker, p_month);
  select * into c from public.timecards(p_month, p_worker);
  if c.content is distinct from p_seen then
    raise exception 'The hours have changed. Look at them again before you sign.';
  end if;
  if c.state = 'ready' then
    return; -- a second tap
  end if;
  if c.state is distinct from 'worker' then
    raise exception 'This month cannot be signed yet.';
  end if;
  insert into public.timecard_month_signs (worker_id, month, nt, ot, bonus, other, content, signature_id)
  values (p_worker, date_trunc('month', p_month)::date, c.nt, c.ot, c.bonus, c.other, c.content, v_signature);
end $$;

create function public.my_admin_signature() returns uuid
language plpgsql stable security definer set search_path = '' as $$
declare
  v_id uuid := (select s.id from public.signatures s where s.admin_id = auth.uid() order by s.created_at desc limit 1);
begin
  if not public.is_admin() then
    raise exception 'Only an admin can sign this.' using errcode = '42501';
  end if;
  if v_id is null then
    raise exception 'Draw your own e-sign in My account first.';
  end if;
  return v_id;
end $$;

create function public.sign_timecard_on_behalf(p_worker uuid, p_seen jsonb, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_signature uuid := public.my_admin_signature();
begin
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Write why you sign for this worker.';
  end if;
  perform public.add_timecard_signs(p_worker, p_seen, v_signature, auth.uid(),
    (select coalesce(nullif(full_name, ''), 'Admin') from public.profiles where id = auth.uid()), btrim(p_reason));
end $$;

-- Approves all of them or none. p_seen: {"<worker id>": "<content>", ...}.
create function public.approve_timecards(p_month date, p_seen jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_signature uuid := public.my_admin_signature();
  v_name text := (select coalesce(nullif(full_name, ''), 'Admin') from public.profiles where id = auth.uid());
  s record;
  c record;
begin
  -- In one order, so that two admins approving at once cannot block each other.
  for s in select key::uuid as worker_id, value as content from jsonb_each_text(p_seen) order by key loop
    perform public.open_timecard(s.worker_id, p_month);
    select * into c from public.timecards(p_month, s.worker_id);
    if c.content is distinct from s.content then
      raise exception 'The hours of % have changed. Look at them again.', c.worker_name;
    end if;
    -- "worker": every day is signed, but not the month, for example because they have left.
    if c.state not in ('ready', 'worker') then
      raise exception 'The timecard of % cannot be approved yet.', c.worker_name;
    end if;
    insert into public.timecard_approvals (worker_id, month, card, admin_id, admin_name, signature_id)
    values (s.worker_id, date_trunc('month', p_month)::date, to_jsonb(c), auth.uid(), v_name, v_signature);
  end loop;
end $$;

create function public.reopen_timecard(p_worker uuid, p_month date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_super_admin() then
    raise exception 'Only a Super Admin can open an approved month.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' then
    raise exception 'Write why you open this month again.';
  end if;
  update public.timecard_approvals
  set reopened_at = now(), reopened_by = auth.uid(), reopen_reason = btrim(p_reason),
      reopened_by_name = (select full_name from public.profiles where id = auth.uid())
  where worker_id = p_worker and month = date_trunc('month', p_month)::date and reopened_at is null;
  if not found then
    raise exception 'This month is not approved any more. Refresh the page.';
  end if;
end $$;

-- ---------------------------------------------------------------------- access

do $$
declare
  t text;
begin
  foreach t in array array['package_times', 'meal_breaks', 'public_holidays', 'late_decisions', 'timecard_adjustments',
    'timecard_signs', 'timecard_month_signs', 'timecard_approvals'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.is_admin()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy "admins add" on public.public_holidays for insert to authenticated with check ((select public.is_admin()));
create policy "admins remove" on public.public_holidays for delete to authenticated using ((select public.is_admin()));
grant insert, delete on public.public_holidays to authenticated;

revoke all on public.timecard_records, public.late_clock_ins from anon, authenticated;
grant all on public.timecard_records, public.late_clock_ins to service_role;
grant select on public.timecard_records, public.late_clock_ins to authenticated;

revoke execute on function
  public.timecard_start(), public.sg_today(), public.add_package_times(), public.keep_approved_records(),
  public.set_package_times(uuid, date, time, time, time, time), public.set_meal_break(date, numeric, numeric),
  public.timecard_days(date, date, uuid), public.timecards(date, uuid), public.open_timecard(uuid, date),
  public.correct_times(uuid, timestamptz, timestamptz, text), public.decide_late(uuid, boolean, text),
  public.adjust_timecard(uuid, date, numeric, text), public.add_timecard_signs(uuid, jsonb, uuid, uuid, text, text),
  public.sign_timecard_days(uuid, jsonb), public.sign_timecard_month(uuid, date, text), public.my_admin_signature(),
  public.sign_timecard_on_behalf(uuid, jsonb, text), public.approve_timecards(date, jsonb), public.reopen_timecard(uuid, date, text)
from public, anon, authenticated;
-- The first four run as whoever asks, so an admin still sees only what an admin may.
grant execute on function
  public.timecard_start(), public.sg_today(), public.timecard_days(date, date, uuid), public.timecards(date, uuid)
to authenticated, service_role;
grant execute on function
  public.set_package_times(uuid, date, time, time, time, time), public.set_meal_break(date, numeric, numeric),
  public.correct_times(uuid, timestamptz, timestamptz, text), public.decide_late(uuid, boolean, text),
  public.adjust_timecard(uuid, date, numeric, text), public.sign_timecard_on_behalf(uuid, jsonb, text),
  public.approve_timecards(date, jsonb), public.reopen_timecard(uuid, date, text)
to authenticated;
grant execute on function public.sign_timecard_days(uuid, jsonb), public.sign_timecard_month(uuid, date, text) to service_role;
