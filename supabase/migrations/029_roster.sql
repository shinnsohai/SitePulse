-- The roster: where each worker goes on each day, and the briefing for it.
-- Safe to run while the earlier version of the app is still live.
--
-- Admins work on public.roster. Workers only see public.roster_days, a copy that is made when an admin
-- publishes. A worker whose copy does not change is not told again.

-- ------------------------------------------------------------------ the briefing

-- The same for every day, until an admin changes it.
create table public.package_briefings (
  package_id uuid primary key references public.packages (id) on delete cascade,
  place text check (length(place) <= 300),
  contact text check (length(contact) <= 120),
  precautions text check (length(precautions) <= 1000),
  -- An admin's own translations. A worker sees the English where there is none.
  precautions_bn text check (length(precautions_bn) <= 1000),
  precautions_ta text check (length(precautions_ta) <= 1000),
  precautions_zh text check (length(precautions_zh) <= 1000)
);

-- For everyone in a package on one day.
create table public.roster_notes (
  day date not null,
  package_id uuid not null references public.packages (id) on delete cascade,
  note text not null check (btrim(note) <> '' and length(note) <= 500),
  note_bn text check (length(note_bn) <= 500),
  note_ta text check (length(note_ta) <= 500),
  note_zh text check (length(note_zh) <= 500),
  primary key (day, package_id)
);
create index roster_notes_package_idx on public.roster_notes (package_id);

-- -------------------------------------------------------------------- the roster

create table public.roster (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null,
  shift text not null check (shift in ('Day', 'Night')),
  package_id uuid not null references public.packages (id) on delete restrict,
  -- Empty: any area of the package.
  sub_package_id uuid,
  -- The work on this day, which can differ from the worker's trade.
  role_id uuid references public.trades (id) on delete restrict,
  -- Empty: the contact person of the package.
  contact text check (length(contact) <= 120),
  note text check (length(note) <= 300),
  created_at timestamptz not null default clock_timestamp(),
  foreign key (sub_package_id, package_id) references public.sub_packages (id, package_id) on delete restrict
);
create unique index roster_place_idx on public.roster (worker_id, day, shift, package_id, coalesce(sub_package_id, '00000000-0000-0000-0000-000000000000'));
create index roster_day_idx on public.roster (day);
create index roster_package_idx on public.roster (package_id);
create index roster_sub_package_idx on public.roster (sub_package_id);
create index roster_role_idx on public.roster (role_id);

-- What the worker was told.
create table public.roster_days (
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null,
  -- The places of the day with their briefing. Empty when the worker was taken off the roster again.
  plan jsonb not null,
  -- The worker had been told something else before.
  is_change boolean not null,
  published_at timestamptz not null,
  published_by_name text,
  read_at timestamptz,
  -- The kiosk where the worker read it, if not on their own phone.
  read_on text,
  primary key (worker_id, day)
);
create index roster_days_day_idx on public.roster_days (day);

-- What would be sent for each worker and day. It holds IDs, so that a new name does not count as a change.
create view public.roster_plans with (security_invoker = true) as
select r.worker_id, r.day,
  jsonb_agg(jsonb_strip_nulls(jsonb_build_object(
    'shift', r.shift, 'package_id', r.package_id, 'sub_package_id', r.sub_package_id, 'role_id', r.role_id, 'contact', r.contact, 'note', r.note,
    'briefing', to_jsonb(b) - 'package_id', 'day_note', to_jsonb(n) - 'package_id' - 'day'
  )) order by r.shift, r.created_at, r.id) as plan,
  jsonb_agg(jsonb_build_object(
    'id', r.id, 'shift', r.shift, 'package_id', r.package_id, 'sub_package_id', r.sub_package_id, 'role_id', r.role_id, 'contact', r.contact, 'note', r.note
  ) order by r.shift, r.created_at, r.id) as places
from public.roster r
left join public.package_briefings b on b.package_id = r.package_id
left join public.roster_notes n on n.day = r.day and n.package_id = r.package_id
group by r.worker_id, r.day;

-- Everyone with a place on a day, or who was taken off it. state: new, changed, removed (not sent yet), sent, or gone.
create function public.roster_board(p_day date)
returns table (
  worker_id uuid, worker_code text, worker_name text, trade text, places jsonb, state text,
  published_at timestamptz, published_by_name text, read_at timestamptz, read_on text
)
language sql stable set search_path = '' as $$
  with d as (select * from public.roster_plans where day = p_day),
  s as (select * from public.roster_days where day = p_day)
  select w.id, w.worker_code, w.full_name, w.trade, coalesce(d.places, '[]'),
    case
      when d.plan is null then case when s.plan = '[]' then 'gone' else 'removed' end
      when s.plan is null or s.plan = '[]' then 'new'
      when d.plan is distinct from s.plan then 'changed'
      else 'sent' end,
    s.published_at, s.published_by_name, s.read_at, s.read_on
  from d full join s on s.worker_id = d.worker_id
  join public.workers w on w.id = coalesce(d.worker_id, s.worker_id)
  where w.is_active
  order by w.full_name, w.worker_code
$$;

create function public.roster_week(p_from date) returns table (day date, workers int, to_publish int, unread int)
language sql stable set search_path = '' as $$
  select g.d,
    (count(b.worker_id) filter (where b.state not in ('removed', 'gone')))::int,
    (count(b.worker_id) filter (where b.state in ('new', 'changed', 'removed')))::int,
    (count(b.worker_id) filter (where b.state in ('sent', 'gone') and b.read_at is null))::int
  from (select p_from + i as d from generate_series(0, 6) i) g
  left join lateral public.roster_board(g.d) b on true
  group by g.d order by g.d
$$;

-- ---------------------------------------------------------------- what admins do

-- Stops on a day that is over, and on a worker of another company. The messages are shown to people as they are.
create function public.check_roster(p_day date, p_workers uuid[]) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  if p_day is null or p_day < (now() at time zone 'Asia/Singapore')::date then
    raise exception 'This day is over, so its roster cannot change.';
  end if;
  if p_day > (now() at time zone 'Asia/Singapore')::date + 92 then
    raise exception 'The roster goes up to 3 months ahead.';
  end if;
  if exists (
    select 1 from unnest(p_workers) chosen left join public.workers w on w.id = chosen
    where w.id is null or not w.is_active
      or not (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false))
  ) then
    raise exception 'A worker chosen here is switched off or not in your list any more. Refresh the page.';
  end if;
end $$;

create function public.check_roster_place(p_package uuid, p_sub_package uuid, p_role uuid) returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.packages where id = p_package and is_active)
    or p_sub_package is not null and not exists (select 1 from public.sub_packages where id = p_sub_package and package_id = p_package and is_active)
    or p_role is not null and not exists (select 1 from public.trades where id = p_role) then
    raise exception 'The package, area or role is switched off or not in the list any more. Refresh the page.';
  end if;
end $$;

-- Without a role, everyone works in their own trade. p_replace moves those who already have a place on this day.
create function public.assign_roster(
  p_day date, p_workers uuid[], p_shift text, p_package uuid, p_sub_package uuid default null, p_role uuid default null,
  p_contact text default null, p_note text default null, p_replace boolean default true
) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_count int;
begin
  perform public.check_roster(p_day, p_workers);
  perform public.check_roster_place(p_package, p_sub_package, p_role);
  if p_replace then
    delete from public.roster where day = p_day and worker_id = any (p_workers);
  end if;
  insert into public.roster (worker_id, day, shift, package_id, sub_package_id, role_id, contact, note)
  select w.id, p_day, p_shift, p_package, p_sub_package, coalesce(p_role, (select t.id from public.trades t where t.name = w.trade)),
    nullif(btrim(p_contact), ''), nullif(btrim(p_note), '')
  from public.workers w where w.id = any (p_workers)
  on conflict (worker_id, day, shift, package_id, coalesce(sub_package_id, '00000000-0000-0000-0000-000000000000'))
    do update set role_id = excluded.role_id, contact = excluded.contact, note = excluded.note;
  get diagnostics v_count = row_count;
  if exists (select 1 from public.roster where day = p_day and worker_id = any (p_workers) group by worker_id having count(*) > 4) then
    raise exception 'A worker can have up to 4 places on one day.';
  end if;
  return v_count;
end $$;

create function public.edit_roster(
  p_id uuid, p_shift text, p_package uuid, p_sub_package uuid default null, p_role uuid default null, p_contact text default null, p_note text default null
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
  update public.roster
  set shift = p_shift, package_id = p_package, sub_package_id = p_sub_package,
      role_id = coalesce(p_role, (select t.id from public.trades t join public.workers w on w.trade = t.name where w.id = r.worker_id)),
      contact = nullif(btrim(p_contact), ''), note = nullif(btrim(p_note), '')
  where id = p_id;
end $$;

create function public.remove_roster(p_ids uuid[]) returns int
language plpgsql security definer set search_path = '' as $$
declare
  r record;
  v_count int;
begin
  for r in select day, array_agg(worker_id) as workers from public.roster where id = any (p_ids) group by day loop
    perform public.check_roster(r.day, r.workers);
  end loop;
  delete from public.roster where id = any (p_ids);
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- Who already has a place stays as they are. Notes are left out, since they are about one day.
create function public.copy_roster(p_from date, p_to date) returns table (copied int, on_leave int, kept int, left_out int)
language plpgsql security definer set search_path = '' as $$
declare
  v_copy uuid[];
  v_leave int;
  v_kept int;
  v_off int;
begin
  perform public.check_roster(p_to, '{}');
  select array_agg(x.id) filter (where x.why = 'copy'), count(*) filter (where x.why = 'leave'), count(*) filter (where x.why = 'kept'), count(*) filter (where x.why = 'off')
  into v_copy, v_leave, v_kept, v_off
  from (
    select w.id, case
      when not w.is_active or exists (
        select 1 from public.roster f join public.packages p on p.id = f.package_id left join public.sub_packages s on s.id = f.sub_package_id
        where f.day = p_from and f.worker_id = w.id and not (p.is_active and coalesce(s.is_active, true))) then 'off'
      when exists (select 1 from public.roster t where t.day = p_to and t.worker_id = w.id) then 'kept'
      when exists (select 1 from public.leave_requests l where l.worker_id = w.id and l.status = 'Approved' and p_to between l.from_date and l.to_date) then 'leave'
      else 'copy' end as why
    from public.workers w
    where exists (select 1 from public.roster f where f.day = p_from and f.worker_id = w.id)
      and (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false))
  ) x;
  insert into public.roster (worker_id, day, shift, package_id, sub_package_id, role_id, contact, created_at)
  select f.worker_id, p_to, f.shift, f.package_id, f.sub_package_id, f.role_id, f.contact,
    clock_timestamp() + row_number() over (order by f.created_at, f.id) * interval '1 microsecond'
  from public.roster f where f.day = p_from and f.worker_id = any (v_copy);
  return query select coalesce(cardinality(v_copy), 0), v_leave, v_kept, v_off;
end $$;

-- Sends what is new or changed to the workers of this admin, and says who that is.
create function public.publish_roster(p_days date[]) returns table (worker_id uuid, day date, is_change boolean)
language plpgsql security definer set search_path = '' as $$
#variable_conflict use_column
declare
  v_day date;
  v_by text;
  v_sent jsonb;
begin
  foreach v_day in array p_days loop
    perform public.check_roster(v_day, '{}');
  end loop;
  v_by := public.log_name(auth.uid());
  with mine as (
    select w.id from public.workers w
    where w.is_active and (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false))
  ), wanted as (
    select m.id as worker_id, d.day, coalesce(p.plan, '[]') as plan
    from mine m cross join (select distinct unnest(p_days) as day) d
    left join public.roster_plans p on p.worker_id = m.id and p.day = d.day
    left join public.roster_days s on s.worker_id = m.id and s.day = d.day
    where coalesce(p.plan, '[]') is distinct from coalesce(s.plan, '[]')
  ), sent as (
    insert into public.roster_days as t (worker_id, day, plan, is_change, published_at, published_by_name)
    select w.worker_id, w.day, w.plan, false, date_trunc('milliseconds', clock_timestamp()), v_by from wanted w
    on conflict (worker_id, day) do update
      set plan = excluded.plan, is_change = true, published_at = excluded.published_at, published_by_name = excluded.published_by_name, read_at = null, read_on = null
      where t.plan is distinct from excluded.plan
    returning t.worker_id, t.day, t.is_change
  )
  select jsonb_agg(to_jsonb(s)) into v_sent from sent s;
  if v_sent is null then
    return;
  end if;
  perform public.write_admin_log(auth.uid(), v_by, false, 'roster.published', (
    select jsonb_agg(i.item order by i.code) from (
      select w.worker_code as code,
        jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'days', jsonb_agg(x ->> 'day' order by x ->> 'day'), 'changes', '[]'::jsonb) as item
      from jsonb_array_elements(v_sent) x join public.workers w on w.id = (x ->> 'worker_id')::uuid
      group by w.id
    ) i), null);
  return query select (x ->> 'worker_id')::uuid, (x ->> 'day')::date, (x ->> 'is_change')::boolean from jsonb_array_elements(v_sent) x;
end $$;

-- Everyone in a package gets the same briefing, whichever company they are with.
create function public.check_briefing() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin() and public.sees_all_companies(), false) then
    raise exception 'Only an admin who looks after all companies can change this.';
  end if;
end $$;

create function public.save_package_briefing(
  p_package uuid, p_place text, p_contact text, p_precautions text, p_precautions_bn text, p_precautions_ta text, p_precautions_zh text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.package_briefings%rowtype;
  n public.package_briefings%rowtype;
  v_changes jsonb;
begin
  perform public.check_briefing();
  select * into o from public.package_briefings where package_id = p_package for update;
  n := row(p_package, nullif(btrim(p_place), ''), nullif(btrim(p_contact), ''), nullif(btrim(p_precautions), ''),
    nullif(btrim(p_precautions_bn), ''), nullif(btrim(p_precautions_ta), ''), nullif(btrim(p_precautions_zh), ''));
  v_changes := public.log_diff(to_jsonb(o), to_jsonb(n), array['place', 'contact', 'precautions', 'precautions_bn', 'precautions_ta', 'precautions_zh']);
  if v_changes = '[]' then
    return;
  end if;
  if n.place is null and n.contact is null and n.precautions is null and n.precautions_bn is null and n.precautions_ta is null and n.precautions_zh is null then
    delete from public.package_briefings where package_id = p_package;
  else
    insert into public.package_briefings values (n.*)
    on conflict (package_id) do update set place = n.place, contact = n.contact, precautions = n.precautions,
    precautions_bn = n.precautions_bn, precautions_ta = n.precautions_ta, precautions_zh = n.precautions_zh;
  end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'package.briefing',
    (select jsonb_build_array(jsonb_build_object('about', concat_ws(' ', p.code, p.name), 'changes', v_changes)) from public.packages p where p.id = p_package), null);
end $$;

create function public.save_roster_note(p_day date, p_package uuid, p_note text, p_note_bn text, p_note_ta text, p_note_zh text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  o public.roster_notes%rowtype;
  n public.roster_notes%rowtype;
  v_changes jsonb;
begin
  perform public.check_briefing();
  perform public.check_roster(p_day, '{}');
  select * into o from public.roster_notes where day = p_day and package_id = p_package for update;
  n := row(p_day, p_package, nullif(btrim(p_note), ''), nullif(btrim(p_note_bn), ''), nullif(btrim(p_note_ta), ''), nullif(btrim(p_note_zh), ''));
  v_changes := public.log_diff(to_jsonb(o), to_jsonb(n), array['note', 'note_bn', 'note_ta', 'note_zh']);
  if v_changes = '[]' then
    return;
  end if;
  if n.note is null then
    if coalesce(n.note_bn, n.note_ta, n.note_zh) is not null then
      raise exception 'Write the note for the day in English too.';
    end if;
    delete from public.roster_notes where day = p_day and package_id = p_package;
  else
    insert into public.roster_notes values (n.*)
    on conflict (day, package_id) do update set note = n.note, note_bn = n.note_bn, note_ta = n.note_ta, note_zh = n.note_zh;
  end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'roster.note',
    (select jsonb_build_array(jsonb_build_object('about', concat_ws(' ', p.code, p.name), 'days', jsonb_build_array(p_day), 'changes', v_changes))
      from public.packages p where p.id = p_package), null);
end $$;

-- For the server. False when the roster has changed since the worker opened it.
create function public.read_roster(p_worker uuid, p_day date, p_published_at timestamptz, p_kiosk text default null) returns boolean
language plpgsql security definer set search_path = '' as $$
begin
  update public.roster_days set read_at = coalesce(read_at, now()), read_on = case when read_at is null then p_kiosk else read_on end
  where worker_id = p_worker and day = p_day and published_at = p_published_at;
  return found;
end $$;

-- ------------------------------------------------------- working somewhere else

alter table public.attendance_logs
  -- The work done, a name from the trades list: as rostered, or as an admin confirmed.
  add column role text references public.trades (name) on update cascade on delete restrict,
  -- What the worker was told, when they clocked in somewhere else.
  add column rostered jsonb,
  add column role_confirmed_at timestamptz,
  add column role_confirmed_by_name text;
create index attendance_logs_role_idx on public.attendance_logs (role);
create index attendance_logs_role_to_confirm_idx on public.attendance_logs (attendance_date) where rostered is not null and role_confirmed_at is null;

create view public.roles_to_confirm with (security_invoker = true) as
select l.id, l.worker_id, w.worker_code, w.full_name as worker_name, l.trade, l.attendance_date, l.shift, l.clock_in_at,
  p.name as package_name, s.name as sub_package_name, l.package_id, l.rostered
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id
where l.rostered is not null and l.role_confirmed_at is null;

create function public.confirm_role(p_log uuid, p_role uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.attendance_logs%rowtype;
  w public.workers%rowtype;
  v_role text := (select name from public.trades where id = p_role);
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  if v_role is null then
    raise exception 'Choose the role.';
  end if;
  select * into l from public.attendance_logs where id = p_log and rostered is not null and role_confirmed_at is null for update;
  if not found then
    raise exception 'Another admin has already confirmed this. Refresh the page.';
  end if;
  select * into w from public.workers where id = l.worker_id;
  if not (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false)) then
    raise exception 'This worker belongs to another company.';
  end if;
  update public.attendance_logs set role = v_role, role_confirmed_at = now(), role_confirmed_by_name = public.log_name(auth.uid()) where id = p_log;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'role.confirmed',
    jsonb_build_array(jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'about', v_role,
      'days', jsonb_build_array(l.attendance_date), 'changes', '[]'::jsonb)), null);
end $$;

-- The same view, with the new columns.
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
  to_jsonb(dout) as clock_out_device,
  (
    select to_jsonb(c) from public.attendance_corrections c
    where c.log_id = l.id and c.status = 'Approved'
    order by c.decided_at desc limit 1
  ) as correction,
  w.named_employer,
  w.payout_company
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id
left join public.clock_devices di on di.log_id = l.id and di.side = 'in'
left join public.clock_devices dout on dout.log_id = l.id and dout.side = 'out';

-- Two names for one trade: the roster follows the one that stays. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.merge_trades(uuid, uuid)'::regprocedure);
  v_new text := replace(v_old, 'delete from public.trades where id = p_from;',
    'update public.attendance_logs set role = v_into where role = v_from;
  update public.attendance_logs set rostered = replace(rostered::text, p_from::text, p_into::text)::jsonb where rostered::text like ''%'' || p_from || ''%'';
  update public.roster set role_id = p_into where role_id = p_from;
  update public.roster_days set plan = replace(plan::text, p_from::text, p_into::text)::jsonb where plan::text like ''%'' || p_from || ''%'';
  delete from public.trades where id = p_from;');
begin
  if v_new = v_old then raise exception 'merge_trades has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['package_briefings', 'roster_notes', 'roster', 'roster_days'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.is_admin()))', t);
  end loop;
  foreach t in array array['roster', 'roster_days'] loop
    execute format('create policy "own companies only" on public.%I as restrictive for select to authenticated
      using ((select public.sees_all_companies()) or worker_id in (select id from public.workers))', t);
  end loop;
end $$;

revoke all on public.package_briefings, public.roster_notes, public.roster, public.roster_days, public.roster_plans, public.roles_to_confirm, public.attendance_report
  from anon, authenticated;
grant all on public.package_briefings, public.roster_notes, public.roster, public.roster_days, public.roster_plans, public.roles_to_confirm, public.attendance_report
  to service_role;
grant select on public.package_briefings, public.roster_notes, public.roster, public.roster_days, public.roster_plans, public.roles_to_confirm, public.attendance_report
  to authenticated;

revoke all on function public.roster_board(date), public.roster_week(date), public.check_roster(date, uuid[]), public.check_roster_place(uuid, uuid, uuid),
  public.assign_roster(date, uuid[], text, uuid, uuid, uuid, text, text, boolean), public.edit_roster(uuid, text, uuid, uuid, uuid, text, text),
  public.remove_roster(uuid[]), public.copy_roster(date, date), public.publish_roster(date[]), public.check_briefing(),
  public.save_package_briefing(uuid, text, text, text, text, text, text), public.save_roster_note(date, uuid, text, text, text, text),
  public.read_roster(uuid, date, timestamptz, text), public.confirm_role(uuid, uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.roster_board(date), public.roster_week(date),
  public.assign_roster(date, uuid[], text, uuid, uuid, uuid, text, text, boolean), public.edit_roster(uuid, text, uuid, uuid, uuid, text, text),
  public.remove_roster(uuid[]), public.copy_roster(date, date), public.publish_roster(date[]),
  public.save_package_briefing(uuid, text, text, text, text, text, text), public.save_roster_note(date, uuid, text, text, text, text),
  public.confirm_role(uuid, uuid)
  to authenticated;
grant execute on function public.read_roster(uuid, date, timestamptz, text) to service_role;
