-- Shifts that admins make themselves, patterns such as 4 on 3 off, and saving many days of the roster at once.
-- Safe to run while the earlier version of the app is still live. It deletes nothing.

-- ------------------------------------------------------------------------ shifts

create table public.shifts (
  id uuid primary key default gen_random_uuid(),
  -- As in the Excel roster.
  code text not null unique check (code ~ '^[A-Z0-9]{1,8}$' and code not in ('DAY', 'NIGHT', 'OFF', 'REST')),
  name text not null check (btrim(name) <> '' and length(name) <= 80),
  -- What workers choose when they clock in.
  kind text not null check (kind in ('Day', 'Night')),
  starts time not null,
  ends time not null,
  -- Not counted as work.
  break_minutes int not null default 60 check (break_minutes between 0 and 240),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  check (starts <> ends)
);

-- Empty: only Day or Night, as before.
alter table public.roster add column shift_id uuid references public.shifts (id) on delete restrict;
create index roster_shift_idx on public.roster (shift_id);

-- ---------------------------------------------------------------------- patterns

-- steps: [{"days": 4, "on": true, "shift_id": null}, {"days": 3, "on": false}]. Without a shift of its own, a step
-- takes the one that is chosen when the pattern is given to workers.
create table public.roster_patterns (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (btrim(name) <> '' and length(name) <= 80),
  steps jsonb not null check (jsonb_typeof(steps) = 'array'),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);

-- Who works in which pattern. Changing to another one ends the one before.
create table public.worker_patterns (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  pattern_id uuid not null references public.roster_patterns (id) on delete restrict,
  from_day date not null,
  -- Empty: it goes on.
  to_day date,
  -- The day of the pattern that from_day is, counted from 1. Crews of one pattern begin on different days.
  begin_at int not null check (begin_at >= 1),
  shift_id uuid references public.shifts (id) on delete restrict,
  package_id uuid not null references public.packages (id) on delete restrict,
  sub_package_id uuid,
  role_id uuid references public.trades (id) on delete restrict,
  contact text check (length(contact) <= 120),
  -- The roster has been filled up to this day.
  filled_to date not null,
  created_at timestamptz not null default clock_timestamp(),
  check (to_day is null or to_day >= from_day),
  foreign key (sub_package_id, package_id) references public.sub_packages (id, package_id) on delete restrict
);
create index worker_patterns_worker_idx on public.worker_patterns (worker_id, from_day);
create index worker_patterns_pattern_idx on public.worker_patterns (pattern_id);
create index worker_patterns_shift_idx on public.worker_patterns (shift_id);
create index worker_patterns_package_idx on public.worker_patterns (package_id);

-- What is known of one day of one worker besides the places: who made it, and that it is a day off.
create table public.roster_cells (
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null,
  -- Made by filling a pattern. Days that an admin changed by hand are never filled again.
  by_pattern boolean not null,
  -- One day off a week is the rest day.
  off text check (off in ('Off', 'Rest')),
  primary key (worker_id, day)
);
create index roster_cells_day_idx on public.roster_cells (day);

create function public.mark_roster_by_hand() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r public.roster%rowtype;
begin
  if tg_op = 'DELETE' then r := old; else r := new; end if;
  insert into public.roster_cells (worker_id, day, by_pattern)
  select w.id, r.day, false from public.workers w where w.id = r.worker_id
  on conflict (worker_id, day) do update set by_pattern = false, off = null;
  return null;
end $$;
create trigger mark_by_hand after insert or delete or update of shift, shift_id, package_id, sub_package_id on public.roster
  for each row when (current_setting('site_pulse.filling', true) is distinct from 'on') execute function public.mark_roster_by_hand();

-- ----------------------------------------------------- the same views and functions, with shifts

create or replace view public.roster_plans with (security_invoker = true) as
select r.worker_id, r.day,
  jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'shift', r.shift, 'package_id', r.package_id, 'sub_package_id', r.sub_package_id, 'role_id', r.role_id, 'contact', r.contact, 'note', r.note,
    'briefing', to_jsonb(b) - 'package_id', 'day_note', to_jsonb(n) - 'package_id' - 'day',
    'starts', to_char(s.starts, 'HH24:MI'), 'ends', to_char(s.ends, 'HH24:MI')
  )) order by r.shift, r.created_at, r.id) as plan,
  jsonb_agg(jsonb_build_object(
    'id', r.id, 'shift', r.shift, 'shift_id', r.shift_id, 'package_id', r.package_id, 'sub_package_id', r.sub_package_id, 'role_id', r.role_id, 'contact', r.contact, 'note', r.note
  ) order by r.shift, r.created_at, r.id) as places
from public.roster r
left join public.shifts s on s.id = r.shift_id
left join public.package_briefings b on b.package_id = r.package_id
left join public.roster_notes n on n.day = r.day and n.package_id = r.package_id
group by r.worker_id, r.day;

-- Day or Night of a shift. Stops when it is switched off.
create function public.kind_of_shift(p_shift uuid) returns text
language plpgsql stable security definer set search_path = '' as $$
declare
  v_kind text := (select kind from public.shifts where id = p_shift and is_active);
begin
  if v_kind is null then
    raise exception 'The shift is switched off or not in the list any more. Refresh the page.';
  end if;
  return v_kind;
end $$;

drop function public.assign_roster(date, uuid[], text, uuid, uuid, uuid, text, text, boolean);
create function public.assign_roster(
  p_day date, p_workers uuid[], p_shift text, p_package uuid, p_sub_package uuid default null, p_role uuid default null,
  p_contact text default null, p_note text default null, p_replace boolean default true, p_shift_id uuid default null
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  perform public.check_roster(p_day, p_workers);
  perform public.check_roster_place(p_package, p_sub_package, p_role);
  if p_shift_id is not null then
    p_shift := public.kind_of_shift(p_shift_id);
  end if;
  if p_replace then
    delete from public.roster where day = p_day and worker_id = any (p_workers);
  end if;
  insert into public.roster (worker_id, day, shift, shift_id, package_id, sub_package_id, role_id, contact, note)
  select w.id, p_day, p_shift, p_shift_id, p_package, p_sub_package, coalesce(p_role, (select t.id from public.trades t where t.name = w.trade)),
    nullif(btrim(p_contact), ''), nullif(btrim(p_note), '')
  from public.workers w where w.id = any (p_workers)
  on conflict (worker_id, day, shift, package_id, coalesce(sub_package_id, '00000000-0000-0000-0000-000000000000'))
    do update set shift_id = excluded.shift_id, role_id = excluded.role_id, contact = excluded.contact, note = excluded.note;
  get diagnostics v_count = row_count;
  if exists (select 1 from public.roster where day = p_day and worker_id = any (p_workers) group by worker_id having count(*) > 4) then
    raise exception 'A worker can have up to 4 places on one day.';
  end if;
  return v_count;
end $$;

drop function public.edit_roster(uuid, text, uuid, uuid, uuid, text, text);
create function public.edit_roster(
  p_id uuid, p_shift text, p_package uuid, p_sub_package uuid default null, p_role uuid default null, p_contact text default null, p_note text default null,
  p_shift_id uuid default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.roster%rowtype;
begin
  select * into r from public.roster where id = p_id for update;
  if not found then
    raise exception 'This place is not on the roster any more. Refresh the page.';
  end if;
  perform public.check_roster(r.day, array[r.worker_id]);
  perform public.check_roster_place(p_package, p_sub_package, p_role);
  if p_shift_id is not null then
    p_shift := public.kind_of_shift(p_shift_id);
  end if;
  update public.roster
  set shift = p_shift, shift_id = p_shift_id, package_id = p_package, sub_package_id = p_sub_package,
      role_id = coalesce(p_role, (select t.id from public.trades t join public.workers w on w.trade = t.name where w.id = r.worker_id)),
      contact = nullif(btrim(p_contact), ''), note = nullif(btrim(p_note), '')
  where id = p_id;
end $$;

-- Copying a day copies its shifts too. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.copy_roster(date, date)'::regprocedure);
  v_new text := replace(replace(v_old,
    'insert into public.roster (worker_id, day, shift, package_id', 'insert into public.roster (worker_id, day, shift, shift_id, package_id'),
    'select f.worker_id, p_to, f.shift, f.package_id', 'select f.worker_id, p_to, f.shift, f.shift_id, f.package_id');
begin
  if v_new not like '%shift, shift_id, package_id%' or v_new not like '%f.shift, f.shift_id, f.package_id%' then
    raise exception 'copy_roster has changed, so this script does not fit any more.';
  end if;
  execute v_new;
end $$;

-- Two names for one trade: patterns follow the one that stays too.
do $$
declare
  v_old text := pg_get_functiondef('public.merge_trades(uuid, uuid)'::regprocedure);
  v_new text := replace(v_old, 'delete from public.trades where id = p_from;',
    'update public.worker_patterns set role_id = p_into where role_id = p_from;
  delete from public.trades where id = p_from;');
begin
  if v_new = v_old then raise exception 'merge_trades has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- ------------------------------------------------------------------ many days at once

-- Every worker with a place or a day off between two days. Empty fields are left out.
create function public.roster_grid(p_from date, p_to date) returns table (worker_id uuid, days jsonb)
language sql stable set search_path = '' as $$
  with places as (
    select r.worker_id, r.day, jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
      'shift', r.shift, 'shift_id', r.shift_id, 'package_id', r.package_id, 'sub_package_id', r.sub_package_id, 'role_id', r.role_id, 'contact', r.contact, 'note', r.note
    )) order by r.shift, r.created_at, r.id) as places
    from public.roster r where r.day between p_from and p_to group by r.worker_id, r.day
  ), cells as (
    select * from public.roster_cells c where c.day between p_from and p_to
  )
  select coalesce(p.worker_id, c.worker_id), jsonb_object_agg(coalesce(p.day, c.day), jsonb_strip_nulls(jsonb_build_object(
    'places', p.places, 'off', c.off, 'by_pattern', nullif(c.by_pattern, false)
  )))
  from places p full join cells c on c.worker_id = p.worker_id and c.day = p.day
  where p.places is not null or c.off is not null
  group by 1
$$;

-- Days as [{worker, day, off, follow, places: [{shift, shift_id, package_id, sub_package_id, role_id, contact, note}]}].
-- Each one replaces what was there. off: Off or Rest. follow: back to the pattern of the worker.
create function public.save_roster_days(p_days jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_count int;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  for r in select d.day, array_agg(d.worker) as workers, count(*) <> count(distinct d.worker) as twice
    from jsonb_to_recordset(p_days) as d (worker uuid, day date) group by d.day loop
    perform public.check_roster(r.day, r.workers);
    if r.twice then
      raise exception 'A worker is there twice for one day.';
    end if;
  end loop;
  for r in select distinct p.package_id, p.sub_package_id, p.role_id
    from jsonb_to_recordset(p_days) as d (places jsonb) cross join lateral jsonb_to_recordset(coalesce(d.places, '[]')) as p (package_id uuid, sub_package_id uuid, role_id uuid) loop
    perform public.check_roster_place(r.package_id, r.sub_package_id, r.role_id);
  end loop;
  perform public.kind_of_shift(s.shift_id) from (
    select distinct p.shift_id from jsonb_to_recordset(p_days) as d (places jsonb)
    cross join lateral jsonb_to_recordset(coalesce(d.places, '[]')) as p (shift_id uuid) where p.shift_id is not null
  ) s;
  if exists (select 1 from jsonb_to_recordset(p_days) as d (off text, follow boolean, places jsonb)
    where jsonb_array_length(coalesce(d.places, '[]')) > case when d.off is null and not coalesce(d.follow, false) then 4 else 0 end) then
    raise exception 'A day is either off or has up to 4 places.';
  end if;

  perform set_config('site_pulse.filling', 'on', true);
  delete from public.roster x using jsonb_to_recordset(p_days) as d (worker uuid, day date) where x.worker_id = d.worker and x.day = d.day;
  delete from public.roster_cells x using jsonb_to_recordset(p_days) as d (worker uuid, day date) where x.worker_id = d.worker and x.day = d.day;
  insert into public.roster_cells (worker_id, day, by_pattern, off)
  select d.worker, d.day, false, d.off from jsonb_to_recordset(p_days) as d (worker uuid, day date, off text, follow boolean) where not coalesce(d.follow, false);
  get diagnostics v_count = row_count;
  insert into public.roster (worker_id, day, shift, shift_id, package_id, sub_package_id, role_id, contact, note, created_at)
  select d.worker, d.day, coalesce(s.kind, p.shift), p.shift_id, p.package_id, p.sub_package_id,
    coalesce(p.role_id, (select t.id from public.trades t join public.workers w on w.trade = t.name where w.id = d.worker)),
    nullif(btrim(p.contact), ''), nullif(btrim(p.note), ''), clock_timestamp() + p.n * interval '1 millisecond'
  from jsonb_to_recordset(p_days) as d (worker uuid, day date, places jsonb)
  cross join lateral rows from (jsonb_to_recordset(coalesce(d.places, '[]'))
    as (shift text, shift_id uuid, package_id uuid, sub_package_id uuid, role_id uuid, contact text, note text)) with ordinality
    as p (shift, shift_id, package_id, sub_package_id, role_id, contact, note, n)
  left join public.shifts s on s.id = p.shift_id;
  perform set_config('site_pulse.filling', 'off', true);

  for r in select array_agg(distinct d.worker) as workers, min(d.day) as first, max(d.day) as last, count(*)::int as n
    from jsonb_to_recordset(p_days) as d (worker uuid, day date, follow boolean) where d.follow having count(*) > 0 loop
    perform public.fill_worker_patterns(r.workers, r.first, r.last);
    v_count := v_count + r.n;
  end loop;
  return v_count;
exception when unique_violation then
  raise exception 'A worker has the same place twice on one day.';
end $$;

-- ------------------------------------------------------------------ filling patterns

-- One row for each day of a pattern.
create function public.pattern_days(p_steps jsonb) returns table (n int, is_on boolean, shift_id uuid)
language sql immutable set search_path = '' as $$
  select (row_number() over (order by s.at, g))::int, (s.step ->> 'on')::boolean, (s.step ->> 'shift_id')::uuid
  from jsonb_array_elements(p_steps) with ordinality as s (step, at) cross join lateral generate_series(1, (s.step ->> 'days')::int) g
$$;

-- "4 on, 3 off, 4 on N1, 3 off"
create function public.pattern_words(p_steps jsonb) returns text
language sql stable set search_path = '' as $$
  select string_agg(concat_ws(' ', s.step ->> 'days', case when (s.step ->> 'on')::boolean then 'on' else 'off' end, x.code), ', ' order by s.at)
  from jsonb_array_elements(p_steps) with ordinality as s (step, at) left join public.shifts x on x.id = (s.step ->> 'shift_id')::uuid
$$;

-- Does the work for the functions below. Leaves out days that were changed by hand, days that had a place already, and approved leave.
create function public.fill_worker_patterns(p_workers uuid[], p_from date, p_to date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_from date := greatest(p_from, (now() at time zone 'Asia/Singapore')::date);
  v_count int;
begin
  perform set_config('site_pulse.filling', 'on', true);
  delete from public.roster r using public.roster_cells c
  where c.worker_id = r.worker_id and c.day = r.day and c.by_pattern and r.worker_id = any (p_workers) and r.day between v_from and p_to;
  delete from public.roster_cells where by_pattern and worker_id = any (p_workers) and day between v_from and p_to;

  with steps as materialized (
    select p.id, s.n, s.is_on, s.shift_id, (count(*) over (partition by p.id))::int as length
    from public.roster_patterns p cross join lateral public.pattern_days(p.steps) s
    where p.id in (select pattern_id from public.worker_patterns where worker_id = any (p_workers))
  ), lengths as (
    select distinct id, length from steps
  ), planned as materialized (
    select wp.worker_id, d.day, s.is_on, coalesce(s.shift_id, wp.shift_id) as shift_id, wp.package_id, wp.sub_package_id, wp.contact,
      coalesce(wp.role_id, t.id) as role_id
    from public.worker_patterns wp
    join public.workers w on w.id = wp.worker_id and w.is_active
    left join public.trades t on t.name = w.trade
    join lengths on lengths.id = wp.pattern_id
    cross join lateral (
      select g::date as day from generate_series(greatest(v_from, wp.from_day)::timestamp, least(p_to, coalesce(wp.to_day, p_to))::timestamp, interval '1 day') g
    ) d
    join steps s on s.id = wp.pattern_id and s.n = (d.day - wp.from_day + wp.begin_at - 1) % lengths.length + 1
    where wp.worker_id = any (p_workers)
      and not exists (select 1 from public.roster_cells c where c.worker_id = wp.worker_id and c.day = d.day)
      and not exists (select 1 from public.roster r where r.worker_id = wp.worker_id and r.day = d.day)
      and not exists (select 1 from public.leave_requests l where l.worker_id = wp.worker_id and l.status = 'Approved' and d.day between l.from_date and l.to_date)
  ), cells as (
    insert into public.roster_cells (worker_id, day, by_pattern, off)
    select worker_id, day, true, case when not is_on then 'Off' end from planned
  ), places as (
    insert into public.roster (worker_id, day, shift, shift_id, package_id, sub_package_id, role_id, contact)
    select x.worker_id, x.day, s.kind, x.shift_id, x.package_id, x.sub_package_id, x.role_id, x.contact
    from planned x join public.shifts s on s.id = x.shift_id where x.is_on
  )
  select count(*) into v_count from planned;

  -- The last day off of each week is the rest day, which is the Sunday when that is off.
  with weeks as (
    select c.worker_id, max(c.day) filter (where c.off = 'Off' and c.by_pattern and c.day >= v_from) as rest
    from public.roster_cells c
    where c.worker_id = any (p_workers) and c.off is not null and c.day between date_trunc('week', v_from)::date and p_to
    group by c.worker_id, date_trunc('week', c.day)
    having not bool_or(c.off = 'Rest')
  )
  update public.roster_cells c set off = 'Rest' from weeks w where c.worker_id = w.worker_id and c.day = w.rest;
  perform set_config('site_pulse.filling', 'off', true);
  return v_count;
end $$;

-- Ends what these workers followed from this day on, and takes off what was filled for it.
create function public.end_worker_patterns(p_workers uuid[], p_from date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  delete from public.worker_patterns where worker_id = any (p_workers) and from_day >= p_from;
  update public.worker_patterns set to_day = p_from - 1, filled_to = least(filled_to, p_from - 1)
  where worker_id = any (p_workers) and (to_day is null or to_day >= p_from);
  perform set_config('site_pulse.filling', 'on', true);
  delete from public.roster r using public.roster_cells c
  where c.worker_id = r.worker_id and c.day = r.day and c.by_pattern and r.worker_id = any (p_workers) and r.day >= p_from;
  delete from public.roster_cells where by_pattern and worker_id = any (p_workers) and day >= p_from;
  perform set_config('site_pulse.filling', 'off', true);
end $$;

create function public.log_pattern(p_action text, p_workers uuid[], p_about text, p_from date, p_to date) returns void
language sql security definer set search_path = '' as $$
  select public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, p_action, jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'about', p_about, 'days', jsonb_build_array(p_from), 'until', p_to, 'changes', '[]'::jsonb
  )) order by w.worker_code), null)
  from public.workers w where w.id = any (p_workers)
$$;

-- p_replace also takes off what these workers have on those days already. Returns how many days were filled.
create function public.apply_roster_pattern(
  p_workers uuid[], p_pattern uuid, p_begin int, p_shift uuid, p_package uuid, p_sub_package uuid, p_role uuid, p_contact text,
  p_from date, p_to date, p_replace boolean
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  p public.roster_patterns%rowtype;
  v_length int;
  v_count int;
begin
  perform public.check_roster(p_from, p_workers);
  perform public.check_roster(p_to, '{}');
  if p_to < p_from then
    raise exception 'The last day is before the first.';
  end if;
  perform public.check_roster_place(p_package, p_sub_package, p_role);
  select * into p from public.roster_patterns where id = p_pattern and is_active;
  if not found then
    raise exception 'This pattern is switched off or not in the list any more. Refresh the page.';
  end if;
  select count(*) into v_length from public.pattern_days(p.steps);
  if p_begin is null or p_begin not between 1 and v_length then
    raise exception 'Choose the day of the pattern to begin with.';
  end if;
  if p_shift is not null then
    perform public.kind_of_shift(p_shift);
  elsif exists (select 1 from public.pattern_days(p.steps) s where s.is_on and s.shift_id is null) then
    raise exception 'Choose the shift.';
  end if;
  perform public.kind_of_shift(s.shift_id) from public.pattern_days(p.steps) s where s.shift_id is not null;
  perform 1 from public.workers where id = any (p_workers) order by id for update;
  perform public.end_worker_patterns(p_workers, p_from);
  if p_replace then
    perform set_config('site_pulse.filling', 'on', true);
    delete from public.roster where worker_id = any (p_workers) and day between p_from and p_to;
    delete from public.roster_cells where worker_id = any (p_workers) and day between p_from and p_to;
  end if;
  insert into public.worker_patterns (worker_id, pattern_id, from_day, begin_at, shift_id, package_id, sub_package_id, role_id, contact, filled_to)
  select distinct w, p_pattern, p_from, p_begin, p_shift, p_package, p_sub_package, p_role, nullif(btrim(p_contact), ''), p_to from unnest(p_workers) w;
  v_count := public.fill_worker_patterns(p_workers, p_from, p_to);
  perform public.log_pattern('roster.pattern', p_workers, p.name, p_from, p_to);
  return v_count;
end $$;

-- Fills the days ahead again, up to this day, for workers who follow a pattern.
create function public.fill_roster_patterns(p_workers uuid[], p_to date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  c_today constant date := (now() at time zone 'Asia/Singapore')::date;
  r record;
  v_workers uuid[];
  v_count int;
begin
  perform public.check_roster(p_to, p_workers);
  select array_agg(distinct worker_id) into v_workers from public.worker_patterns
  where worker_id = any (p_workers) and (to_day is null or to_day >= c_today);
  if v_workers is null then
    raise exception 'Nobody chosen here follows a pattern.';
  end if;
  for r in select distinct package_id, sub_package_id, role_id from public.worker_patterns where worker_id = any (v_workers) and (to_day is null or to_day >= c_today) loop
    perform public.check_roster_place(r.package_id, r.sub_package_id, r.role_id);
  end loop;
  perform 1 from public.workers where id = any (v_workers) order by id for update;
  v_count := public.fill_worker_patterns(v_workers, c_today, p_to);
  update public.worker_patterns set filled_to = least(greatest(filled_to, p_to), coalesce(to_day, p_to))
  where worker_id = any (v_workers) and (to_day is null or to_day >= c_today);
  perform public.log_pattern('roster.pattern_filled', v_workers, null, c_today, p_to);
  return v_count;
end $$;

-- Days that were changed by hand stay.
create function public.stop_roster_pattern(p_workers uuid[], p_from date) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_workers uuid[];
begin
  perform public.check_roster(p_from, p_workers);
  select array_agg(distinct worker_id) into v_workers from public.worker_patterns where worker_id = any (p_workers) and (to_day is null or to_day >= p_from);
  if v_workers is null then
    raise exception 'Nobody chosen here follows a pattern.';
  end if;
  perform public.end_worker_patterns(v_workers, p_from);
  perform public.log_pattern('roster.pattern_stopped', v_workers, null, p_from, null);
  return cardinality(v_workers);
end $$;

-- -------------------------------------------------------------------- the two lists

create function public.save_shift(
  p_id uuid, p_code text, p_name text, p_kind text, p_starts time, p_ends time, p_break int, p_active boolean
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  o public.shifts%rowtype;
  n public.shifts%rowtype;
  v_changes jsonb;
begin
  perform public.check_briefing();
  if p_starts = p_ends then
    raise exception 'The start and the finish are the same.';
  end if;
  if p_break >= mod((extract(epoch from p_ends - p_starts) / 60)::int + 1440, 1440) then
    raise exception 'The break is longer than the shift.';
  end if;
  if upper(btrim(p_code)) in ('DAY', 'NIGHT', 'OFF', 'REST') then
    raise exception 'DAY, NIGHT, OFF and REST mean something else in the Excel roster. Choose another code.';
  end if;
  if p_id is not null then
    select * into o from public.shifts where id = p_id for update;
    if not found then
      raise exception 'This shift is not in the list any more. Refresh the page.';
    end if;
    if o.kind <> p_kind and (exists (select 1 from public.roster where shift_id = p_id) or exists (select 1 from public.worker_patterns where shift_id = p_id)) then
      raise exception 'This shift is on the roster, so it stays %. Add another shift instead.', o.kind;
    end if;
    update public.shifts set code = upper(btrim(p_code)), name = btrim(p_name), kind = p_kind, starts = p_starts, ends = p_ends, break_minutes = p_break, is_active = p_active
    where id = p_id returning * into n;
  else
    insert into public.shifts (code, name, kind, starts, ends, break_minutes, is_active)
    values (upper(btrim(p_code)), btrim(p_name), p_kind, p_starts, p_ends, p_break, p_active) returning * into n;
  end if;
  v_changes := public.log_diff(to_jsonb(o), to_jsonb(n), array['code', 'name', 'kind', 'starts', 'ends', 'break_minutes', 'is_active']);
  if v_changes <> '[]' then
    perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, case when p_id is null then 'shift.added' else 'shift.edited' end,
      jsonb_build_array(jsonb_build_object('about', n.code || ' ' || n.name, 'changes', v_changes)), null);
  end if;
  return n.id;
exception when unique_violation then
  raise exception 'Another shift has this code.';
end $$;

create function public.save_roster_pattern(p_id uuid, p_name text, p_steps jsonb, p_active boolean) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  o public.roster_patterns%rowtype;
  n public.roster_patterns%rowtype;
  v_length int;
  v_changes jsonb;
begin
  perform public.check_briefing();
  if jsonb_typeof(p_steps) is distinct from 'array' or exists (
    select 1 from jsonb_array_elements(p_steps) s
    where jsonb_typeof(s -> 'on') is distinct from 'boolean' or coalesce(s ->> 'days', '') !~ '^[1-9][0-9]?$' or (s ->> 'on' = 'false' and s ->> 'shift_id' is not null)
  ) then
    raise exception 'Enter the days of each step.';
  end if;
  select count(*) into v_length from public.pattern_days(p_steps);
  if v_length not between 2 and 92 or not exists (select 1 from public.pattern_days(p_steps) where is_on) then
    raise exception 'A pattern needs days on, and 2 to 92 days in all.';
  end if;
  if exists (select 1 from public.pattern_days(p_steps) d where d.shift_id is not null and not exists (select 1 from public.shifts s where s.id = d.shift_id)) then
    raise exception 'A shift chosen here was deleted. Refresh the page.';
  end if;
  if p_id is not null then
    select * into o from public.roster_patterns where id = p_id for update;
    if not found then
      raise exception 'This pattern is not in the list any more. Refresh the page.';
    end if;
    if o.steps is distinct from p_steps and exists (select 1 from public.worker_patterns where pattern_id = p_id) then
      raise exception 'Workers follow this pattern, so its days stay as they are. Add another pattern and move them.';
    end if;
    update public.roster_patterns set name = btrim(p_name), steps = p_steps, is_active = p_active where id = p_id returning * into n;
  else
    insert into public.roster_patterns (name, steps, is_active) values (btrim(p_name), p_steps, p_active) returning * into n;
  end if;
  v_changes := public.log_diff(to_jsonb(o) || jsonb_build_object('steps', public.pattern_words(o.steps)), to_jsonb(n) || jsonb_build_object('steps', public.pattern_words(n.steps)),
    array['name', 'steps', 'is_active']);
  if v_changes <> '[]' then
    perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, case when p_id is null then 'pattern.added' else 'pattern.edited' end,
      jsonb_build_array(jsonb_build_object('about', n.name, 'changes', v_changes)), null);
  end if;
  return n.id;
exception when unique_violation then
  raise exception 'Another pattern has this name.';
end $$;

-- Only what was never used.
create function public.delete_shift(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  s public.shifts%rowtype;
begin
  perform public.check_briefing();
  if exists (select 1 from public.roster_patterns p cross join lateral public.pattern_days(p.steps) d where d.shift_id = p_id) then
    raise exception 'This shift is used, so it cannot be deleted. Switch it off instead.';
  end if;
  delete from public.shifts where id = p_id returning * into s;
  if found then
    perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'shift.deleted',
      jsonb_build_array(jsonb_build_object('about', s.code || ' ' || s.name, 'changes', '[]'::jsonb)), null);
  end if;
exception when foreign_key_violation or restrict_violation then
  raise exception 'This shift is used, so it cannot be deleted. Switch it off instead.';
end $$;

create function public.delete_roster_pattern(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_briefing();
  delete from public.roster_patterns where id = p_id returning name into v_name;
  if found then
    perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pattern.deleted',
      jsonb_build_array(jsonb_build_object('about', v_name, 'changes', '[]'::jsonb)), null);
  end if;
exception when foreign_key_violation or restrict_violation then
  raise exception 'This pattern is used, so it cannot be deleted. Switch it off instead.';
end $$;

-- A few to begin with.
insert into public.roster_patterns (name, steps) values
  ('4334 (4 on, 3 off, 3 on, 4 off)', '[{"days": 4, "on": true}, {"days": 3, "on": false}, {"days": 3, "on": true}, {"days": 4, "on": false}]'),
  ('6 on, 1 off', '[{"days": 6, "on": true}, {"days": 1, "on": false}]');

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['shifts', 'roster_patterns', 'worker_patterns', 'roster_cells'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.is_admin()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
  foreach t in array array['worker_patterns', 'roster_cells'] loop
    execute format('create policy "own companies only" on public.%I as restrictive for select to authenticated
      using ((select public.sees_all_companies()) or worker_id in (select id from public.workers))', t);
  end loop;
end $$;

do $$
declare
  f regprocedure;
begin
  for f in select p.oid::regprocedure from pg_proc p where p.pronamespace = 'public'::regnamespace and p.proname in (
    'mark_roster_by_hand', 'kind_of_shift', 'assign_roster', 'edit_roster', 'roster_grid', 'save_roster_days', 'pattern_days', 'pattern_words', 'fill_worker_patterns',
    'end_worker_patterns', 'log_pattern', 'apply_roster_pattern', 'fill_roster_patterns', 'stop_roster_pattern', 'save_shift', 'save_roster_pattern', 'delete_shift', 'delete_roster_pattern'
  ) loop
    execute format('revoke all on function %s from public, anon, authenticated, service_role', f);
    if f::text !~ '(mark_roster_by_hand|kind_of_shift|pattern_days|pattern_words|fill_worker_patterns|end_worker_patterns|log_pattern)\(' then
      execute format('grant execute on function %s to authenticated', f);
    end if;
  end loop;
end $$;
