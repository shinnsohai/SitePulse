-- Pay rules, each worker's pay, and leave balances.
-- Safe to run while the earlier version of the app is still live.
--
-- Only Super Admins, and admins given Payroll, can read what people earn. Every change goes through a
-- function here, which checks who asks and writes it to the logs.

-- ------------------------------------------------------------------ who sees pay

alter table public.profiles add column payroll boolean not null default false;

create function public.can_see_pay() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'site_admin', 'super_admin') and not must_change_password
      and (role = 'super_admin' or payroll)
  );
$$;

-- ------------------------------------------------------------------------- rules

create table public.pay_rule_sets (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and name <> '' and length(name) <= 80),
  note text check (length(note) <= 300),
  -- What a worker's rate is for: one hour, or one month.
  basis text not null check (basis in ('hour', 'month')),
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);
create unique index pay_rule_sets_name_idx on public.pay_rule_sets (lower(name));

-- The whole set as it is from a day on, until the next version.
create table public.pay_rule_versions (
  id uuid primary key default gen_random_uuid(),
  set_id uuid not null references public.pay_rule_sets (id) on delete cascade,
  from_date date not null check (from_date >= '2026-12-01'),
  settings jsonb not null check (jsonb_typeof(settings) = 'object'),
  lines jsonb not null check (jsonb_typeof(lines) = 'array'),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  unique (set_id, from_date)
);

-- The company's own columns, such as Transport or Dormitory.
create table public.pay_items (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and name <> '' and length(name) <= 60),
  kind text not null check (kind in ('allowance', 'deduction')),
  -- 'rate': the amount is a number of hours of the worker's rate, for each day worked.
  unit text not null check (unit in ('month', 'day', 'hour', 'rate')),
  -- A monthly one gets smaller when there are unpaid days.
  reduces boolean not null default false,
  is_active boolean not null default true,
  created_at timestamptz not null default clock_timestamp()
);
create unique index pay_items_name_idx on public.pay_items (lower(name));

-- ------------------------------------------------------------------ each worker

create table public.worker_pay (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  from_date date not null check (from_date >= '2026-12-01'),
  set_id uuid not null references public.pay_rule_sets (id) on delete restrict,
  rate numeric(10, 2) not null check (rate > 0),
  -- Rates of their own, such as {"OT": "1.5x", "Rest day": "24.00"}. They replace the ones in the rules.
  own jsonb not null default '{}' check (jsonb_typeof(own) = 'object'),
  -- The amount of each pay item, by its ID.
  items jsonb not null default '{}' check (jsonb_typeof(items) = 'object'),
  min_hours numeric(5, 1) check (min_hours between 0 and 400),
  rest_day text check (rest_day in ('Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday')),
  cpf boolean not null default false,
  saved_by_name text,
  saved_at timestamptz not null default now(),
  unique (worker_id, from_date)
);
create index worker_pay_set_idx on public.worker_pay (set_id);

-- What leave days are worked out from. It says nothing about money, so every admin of the worker can read it.
create table public.worker_leave (
  worker_id uuid primary key references public.workers (id) on delete cascade,
  joined_on date not null,
  -- Days of annual leave a year in the contract. Empty: as in the rules.
  annual_days numeric(4, 1) check (annual_days between 0 and 365),
  -- What the app cannot know about the first year: days kept from the year before, and days taken elsewhere.
  opening_year int not null default 2027 check (opening_year between 2026 and 2100),
  carried numeric(4, 1) not null default 0 check (carried between 0 and 365),
  annual_used numeric(4, 1) not null default 0 check (annual_used between 0 and 365),
  sick_used numeric(4, 1) not null default 0 check (sick_used between 0 and 365),
  hospital_used numeric(4, 1) not null default 0 check (hospital_used between 0 and 365)
);

-- The rest day of one week, moved to another day.
create table public.rest_day_swaps (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  from_day date not null,
  to_day date not null check (to_day <> from_day and abs(to_day - from_day) <= 6),
  saved_by_name text,
  unique (worker_id, from_day),
  unique (worker_id, to_day)
);

-- ------------------------------------------------------------------------- leave

alter table public.leave_requests drop constraint leave_requests_kind_check;
alter table public.leave_requests add constraint leave_requests_kind_check
  check (kind in ('Annual leave', 'Urgent leave', 'MC', 'Hospital leave', 'Leave', 'Other'));
-- How many of the last days are not paid. Rest days and public holidays inside the leave are not counted.
alter table public.leave_requests add column unpaid_days int not null default 0 check (unpaid_days between 0 and 400);

drop view public.leave_report;
create view public.leave_report with (security_invoker = true) as
select r.*, w.worker_code, w.full_name as worker_name, w.trade, w.packages, w.sub_packages, w.named_employer, w.payout_company
from public.leave_requests r join public.workers w on w.id = r.worker_id;
revoke all on public.leave_report from anon, authenticated;
grant all on public.leave_report to service_role;
grant select on public.leave_report to authenticated;

-- As before, and with the days that are not paid.
drop function public.decide_leave(uuid, boolean, text);
create function public.decide_leave(p_id uuid, p_approve boolean, p_note text default null, p_unpaid_days int default 0) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.leave_requests;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can decide this.' using errcode = '42501';
  end if;
  select * into l from public.leave_requests where id = p_id for update;
  if not found or not (l.status = 'Pending' or (l.status = 'Approved' and not p_approve)) then
    raise exception 'Another admin has already decided this. Refresh the page.';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why, so that the worker knows.';
  end if;
  if p_approve and coalesce(p_unpaid_days, 0) not between 0 and l.to_date - l.from_date + 1 then
    raise exception 'The unpaid days cannot be more than the days of leave.';
  end if;
  update public.leave_requests
  set status = case when p_approve then 'Approved' when l.status = 'Approved' then 'Cancelled' else 'Rejected' end,
      unpaid_days = case when p_approve then coalesce(p_unpaid_days, 0) else 0 end,
      decided_at = now(),
      decided_by = auth.uid(),
      decided_by_name = (select full_name from public.profiles where id = auth.uid()),
      decision_note = nullif(btrim(p_note), '')
  where id = p_id;
end $$;

-- The logs also name the unpaid days of a leave.
do $$
declare
  v_old text := pg_get_functiondef('public.log_item(text, text, jsonb, jsonb)'::regprocedure);
  v_part text := $q$'leave.' || lower(n ->> 'status'), 'reason', n -> 'decision_note')$q$;
  v_new text := replace(v_old, v_part, v_part || $q$
      || case when (n ->> 'unpaid_days')::int > 0 then jsonb_build_object('changes', jsonb_build_array(jsonb_build_object('field', 'unpaid_days', 'from', null, 'to', n -> 'unpaid_days'))) else '{}' end$q$);
begin
  if v_new = v_old then raise exception 'log_item is not as expected.'; end if;
  execute v_new;
end $$;

-- What a leave balance needs, without anything about money. For the server it is about anyone, for an
-- admin about their own workers. Workers whose start date is not known are left out.
create function public.leave_facts(p_workers uuid[] default null)
returns table (
  worker_id uuid, joined_on date, annual_days numeric, opening_year int, carried numeric, annual_used numeric, sick_used numeric, hospital_used numeric,
  settings jsonb, rest_day text, swaps jsonb
)
language sql stable security definer set search_path = '' as $$
  select l.worker_id, l.joined_on, l.annual_days, l.opening_year, l.carried, l.annual_used, l.sick_used, l.hospital_used,
    (select jsonb_object_agg(key, value) from jsonb_each(v.settings) where key in ('annual_first', 'annual_step', 'annual_max', 'sick_days', 'hospital_days')),
    coalesce(p.rest_day, v.settings ->> 'rest_day', 'Sunday'),
    coalesce((select jsonb_agg(jsonb_build_object('from', s.from_day, 'to', s.to_day) order by s.from_day) from public.rest_day_swaps s where s.worker_id = l.worker_id), '[]')
  from public.worker_leave l
  join public.workers w on w.id = l.worker_id
  -- The one in force today, or else the first one to come.
  left join lateral (
    select * from public.worker_pay x where x.worker_id = l.worker_id
    order by x.from_date > (now() at time zone 'Asia/Singapore')::date, abs(x.from_date - (now() at time zone 'Asia/Singapore')::date) limit 1
  ) p on true
  left join lateral (
    select * from public.pay_rule_versions x where x.set_id = p.set_id
    order by x.from_date > (now() at time zone 'Asia/Singapore')::date, abs(x.from_date - (now() at time zone 'Asia/Singapore')::date) limit 1
  ) v on true
  where (p_workers is null or l.worker_id = any (p_workers))
    and (auth.uid() is null or (public.is_admin()
      and (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false))));
$$;

-- ----------------------------------------------------------------------- changes

create function public.check_pay_rules_admin() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not (coalesce(public.can_see_pay(), false) and coalesce(public.sees_all_companies(), false)) then
    raise exception 'Only a Super Admin, or a Payroll admin of all companies, can change the pay rules.' using errcode = '42501';
  end if;
end $$;

-- "Normal day, 8 to 10 hours: 1.5 x rate (own OT)", for the logs.
create function public.pay_line_words(l jsonb) returns text
language sql immutable set search_path = '' as $$
  select concat_ws(', ', l ->> 'when',
    case when l ->> 'to' is not null then concat(l ->> 'from', ' to ', l ->> 'to', ' hours') when (l ->> 'from')::numeric > 0 then concat('over ', l ->> 'from', ' hours') end,
    case l ->> 'pays' when 'times' then concat(l ->> 'value', 'x rate') when 'hour' then concat('$', l ->> 'value', ' an hour') else concat('$', l ->> 'value', ' a day') end,
    case when l ->> 'floor' is not null then concat('never less than ', l ->> 'floor', ' days of pay') end,
    case when l ->> 'own' is not null then concat('own ', l ->> 'own') end);
$$;

-- Saves pay items and whole rule sets in one go: all of it, or nothing.
-- An item or set without an ID is new, unless its name is already there.
create function public.save_pay_rules(p_items jsonb, p_sets jsonb, p_from date, p_reason text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  e jsonb;
  i public.pay_items;
  s public.pay_rule_sets;
  v public.pay_rule_versions;
  v_id uuid;
  v_changes jsonb;
  v_log jsonb := '[]';
begin
  perform public.check_pay_rules_admin();
  for e in select * from jsonb_array_elements(p_items) loop
    select * into i from public.pay_items where id = (e ->> 'id')::uuid or (e ->> 'id' is null and lower(name) = lower(e ->> 'name')) for update;
    if not found then
      if e ->> 'id' is not null then raise exception 'A pay item was deleted. Refresh the page.'; end if;
      insert into public.pay_items (name, kind, unit, reduces, is_active)
      values (e ->> 'name', e ->> 'kind', e ->> 'unit', (e ->> 'reduces')::boolean, (e ->> 'is_active')::boolean);
      v_log := v_log || jsonb_build_object('about', 'Pay item ' || (e ->> 'name'), 'changes', public.log_diff('{}', e, array['kind', 'unit', 'reduces']));
    else
      if (i.kind, i.unit) is distinct from (e ->> 'kind', e ->> 'unit') and exists (select 1 from public.worker_pay w where w.items ? i.id::text) then
        raise exception '% is already used in workers'' pay, so its type stays. Add a new pay item instead.', i.name;
      end if;
      v_changes := public.log_diff(to_jsonb(i), e, array['name', 'kind', 'unit', 'reduces', 'is_active']);
      if v_changes <> '[]' then
        update public.pay_items set name = e ->> 'name', kind = e ->> 'kind', unit = e ->> 'unit', reduces = (e ->> 'reduces')::boolean, is_active = (e ->> 'is_active')::boolean
        where id = i.id;
        v_log := v_log || jsonb_build_object('about', 'Pay item ' || i.name, 'changes', v_changes);
      end if;
    end if;
  end loop;

  for e in select * from jsonb_array_elements(p_sets) loop
    v_changes := '[]';
    select * into s from public.pay_rule_sets where id = (e ->> 'id')::uuid or (e ->> 'id' is null and lower(name) = lower(e ->> 'name')) for update;
    if not found then
      if e ->> 'id' is not null then raise exception 'A rule set was deleted. Refresh the page.'; end if;
      insert into public.pay_rule_sets (name, note, basis) values (e ->> 'name', e ->> 'note', e ->> 'basis') returning id into v_id;
      v := null;
      v_changes := public.log_diff('{}', e, array['basis', 'note']);
    else
      v_id := s.id;
      if s.basis <> e ->> 'basis' and exists (select 1 from public.worker_pay w where w.set_id = s.id) then
        raise exception 'Workers are on %, so it stays paid by the %. Make a new rule set instead.', s.name, s.basis;
      end if;
      v_changes := public.log_diff(to_jsonb(s), e, array['name', 'basis', 'note']);
      update public.pay_rule_sets set name = e ->> 'name', note = e ->> 'note', basis = e ->> 'basis' where id = s.id;
      select * into v from public.pay_rule_versions where set_id = s.id and from_date <= p_from order by from_date desc limit 1;
    end if;
    if v.id is null or v.settings is distinct from e -> 'settings' or v.lines is distinct from e -> 'lines' then
      insert into public.pay_rule_versions (set_id, from_date, settings, lines, saved_by_name)
      values (v_id, p_from, e -> 'settings', e -> 'lines', me)
      on conflict (set_id, from_date) do update set settings = excluded.settings, lines = excluded.lines, saved_by_name = excluded.saved_by_name, saved_at = now();
      v_changes := v_changes
        || public.log_diff(coalesce(v.settings, '{}'), e -> 'settings', array(select jsonb_object_keys(coalesce(v.settings, '{}') || (e -> 'settings')) order by 1))
        || coalesce((
          select jsonb_agg(jsonb_build_object('field', 'Rule ' || name, 'from', o.words, 'to', n.words) order by name)
          from (select l ->> 'name' as name, string_agg(public.pay_line_words(l), '; ' order by o) as words from jsonb_array_elements(coalesce(v.lines, '[]')) with ordinality x (l, o) group by 1) o
          full join (select l ->> 'name' as name, string_agg(public.pay_line_words(l), '; ' order by o) as words from jsonb_array_elements(e -> 'lines') with ordinality x (l, o) group by 1) n using (name)
          where o.words is distinct from n.words), '[]');
    end if;
    if v_changes <> '[]' then
      v_log := v_log || (jsonb_strip_nulls(jsonb_build_object('about', e ->> 'name', 'days', jsonb_build_array(p_from), 'reason', nullif(btrim(p_reason), '')))
        || jsonb_build_object('changes', v_changes));
    end if;
  end loop;
  if v_log <> '[]' then
    perform public.write_admin_log(auth.uid(), me, false, 'pay_rules.saved', v_log, null);
  end if;
end $$;

create function public.set_pay_rules_active(p_set uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  update public.pay_rule_sets set is_active = p_active where id = p_set and is_active <> p_active returning name into v_name;
  if v_name is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, case when p_active then 'pay_rules.on' else 'pay_rules.off' end,
    jsonb_build_array(jsonb_build_object('about', v_name)), null);
end $$;

-- A whole set that nobody is on, or one version that has not started yet.
create function public.delete_pay_rules(p_set uuid, p_from date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  select name into v_name from public.pay_rule_sets where id = p_set for update;
  if v_name is null then return; end if;
  if p_from is null then
    if exists (select 1 from public.worker_pay where set_id = p_set) then
      raise exception 'Workers are or were on this rule set, so it cannot be deleted. Switch it off instead.';
    end if;
    delete from public.pay_rule_sets where id = p_set;
  else
    if p_from <= (now() at time zone 'Asia/Singapore')::date then
      raise exception 'These rules have already started. Save new ones from a later day instead.';
    end if;
    if not exists (select 1 from public.pay_rule_versions where set_id = p_set and from_date < p_from) then
      raise exception 'These are the only rules of this set. Delete the whole set instead.';
    end if;
    delete from public.pay_rule_versions where set_id = p_set and from_date = p_from;
  end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay_rules.deleted',
    jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('about', v_name, 'days', case when p_from is not null then jsonb_build_array(p_from) end))), null);
end $$;

create function public.delete_pay_item(p_item uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  if exists (select 1 from public.worker_pay where items ? p_item::text) then
    raise exception 'This pay item is used in workers'' pay, so it cannot be deleted. Switch it off instead.';
  end if;
  delete from public.pay_items where id = p_item returning name into v_name;
  if v_name is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay_rules.deleted', jsonb_build_array(jsonb_build_object('about', 'Pay item ' || v_name)), null);
end $$;

create function public.check_pay_worker(p_worker uuid) returns public.workers
language plpgsql stable security definer set search_path = '' as $$
declare
  w public.workers;
begin
  if not coalesce(public.can_see_pay(), false) then
    raise exception 'Only Super Admins and Payroll admins can change pay.' using errcode = '42501';
  end if;
  select * into w from public.workers where id = p_worker;
  if not found then raise exception 'A worker was deleted. Refresh the page.'; end if;
  if not (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false)) then
    raise exception '% belongs to another company.', w.full_name;
  end if;
  return w;
end $$;

-- A worker's pay with names instead of IDs, for the logs.
create function public.pay_words(p jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p is null then '{}' else
    jsonb_build_object('pay_rules', (select name from public.pay_rule_sets where id = (p ->> 'set_id')::uuid),
      'rate', (p ->> 'rate')::numeric(10, 2), 'min_hours', (p ->> 'min_hours')::numeric(5, 1), 'rest_day', p -> 'rest_day', 'cpf', coalesce((p ->> 'cpf')::boolean, false))
    || coalesce((select jsonb_object_agg(key || ' rate', value) from jsonb_each(p -> 'own')), '{}')
    || coalesce((select jsonb_object_agg(i.name, x.value) from jsonb_each(p -> 'items') x join public.pay_items i on i.id::text = x.key), '{}') end;
$$;

-- Each row is {worker_id, pay, leave}. All rows are saved, or none.
create function public.save_worker_pay(p_rows jsonb, p_reason text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  e jsonb;
  p jsonb;
  l jsonb;
  w public.workers;
  v_old jsonb;
  v_new jsonb;
  v_changes jsonb;
  v_log jsonb := '[]';
  v_count int := 0;
begin
  for e in select * from jsonb_array_elements(p_rows) loop
    w := public.check_pay_worker((e ->> 'worker_id')::uuid);
    v_changes := '[]';
    p := nullif(e -> 'pay', 'null');
    l := nullif(e -> 'leave', 'null');
    if p is not null then
      select to_jsonb(x) into v_old from public.worker_pay x where x.worker_id = w.id and x.from_date <= (p ->> 'from_date')::date order by x.from_date desc limit 1;
      if not exists (select 1 from public.pay_rule_sets where id = (p ->> 'set_id')::uuid and (is_active or id = (v_old ->> 'set_id')::uuid)) then
        raise exception 'The rule set for % is switched off or was deleted.', w.full_name;
      end if;
      if exists (select 1 from jsonb_object_keys(p -> 'items') k where k not in (select id::text from public.pay_items)) then
        raise exception 'A pay item was deleted. Refresh the page.';
      end if;
      v_old := public.pay_words(v_old);
      v_new := public.pay_words(p);
      v_changes := public.log_diff(v_old, v_new, array(select jsonb_object_keys(v_old || v_new) order by 1));
      if v_changes <> '[]' then
        insert into public.worker_pay (worker_id, from_date, set_id, rate, own, items, min_hours, rest_day, cpf, saved_by_name)
        values (w.id, (p ->> 'from_date')::date, (p ->> 'set_id')::uuid, (p ->> 'rate')::numeric, p -> 'own', p -> 'items', (p ->> 'min_hours')::numeric,
          p ->> 'rest_day', coalesce((p ->> 'cpf')::boolean, false), me)
        on conflict (worker_id, from_date) do update set set_id = excluded.set_id, rate = excluded.rate, own = excluded.own, items = excluded.items,
          min_hours = excluded.min_hours, rest_day = excluded.rest_day, cpf = excluded.cpf, saved_by_name = excluded.saved_by_name, saved_at = now();
        v_changes := v_changes || jsonb_build_object('field', 'pay_from', 'to', p -> 'from_date');
      end if;
    end if;
    if l is not null then
      select to_jsonb(x) into v_old from public.worker_leave x where x.worker_id = w.id;
      insert into public.worker_leave (worker_id, joined_on, annual_days, opening_year, carried, annual_used, sick_used, hospital_used)
      values (w.id, (l ->> 'joined_on')::date, (l ->> 'annual_days')::numeric, (l ->> 'opening_year')::int, (l ->> 'carried')::numeric, (l ->> 'annual_used')::numeric,
        (l ->> 'sick_used')::numeric, (l ->> 'hospital_used')::numeric)
      on conflict (worker_id) do update set joined_on = excluded.joined_on, annual_days = excluded.annual_days, opening_year = excluded.opening_year,
        carried = excluded.carried, annual_used = excluded.annual_used, sick_used = excluded.sick_used, hospital_used = excluded.hospital_used;
      select to_jsonb(x) into v_new from public.worker_leave x where x.worker_id = w.id;
      v_changes := v_changes || public.log_diff(coalesce(v_old, '{"opening_year": 2027, "carried": 0.0, "annual_used": 0.0, "sick_used": 0.0, "hospital_used": 0.0}'), v_new,
        array['joined_on', 'annual_days', 'opening_year', 'carried', 'annual_used', 'sick_used', 'hospital_used']);
    end if;
    if v_changes <> '[]' then
      v_count := v_count + 1;
      v_log := v_log || (jsonb_strip_nulls(jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'reason', nullif(btrim(p_reason), '')))
        || jsonb_build_object('changes', v_changes));
    end if;
  end loop;
  if v_count > 0 then
    perform public.write_admin_log(auth.uid(), me, false, 'pay.saved', v_log, null);
  end if;
  return v_count;
end $$;

-- Only what has not started yet.
create function public.delete_worker_pay(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  p public.worker_pay;
  w public.workers;
begin
  select * into p from public.worker_pay where id = p_id for update;
  if not found then
    perform public.check_pay_worker(null);
    return;
  end if;
  w := public.check_pay_worker(p.worker_id);
  if p.from_date <= (now() at time zone 'Asia/Singapore')::date then
    raise exception 'This pay has already started. Save a new one instead.';
  end if;
  delete from public.worker_pay where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay.deleted',
    jsonb_build_array(jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'about', 'Pay from', 'days', jsonb_build_array(p.from_date))), null);
end $$;

-- Moves one rest day, or moves it back when p_to is empty.
create function public.swap_rest_day(p_workers uuid[], p_from date, p_to date default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  v_id uuid;
  w public.workers;
  v_log jsonb := '[]';
begin
  if p_to is not null and (p_to = p_from or abs(p_to - p_from) > 6) then
    raise exception 'Choose another day, at most 6 days before or after the rest day.';
  end if;
  foreach v_id in array p_workers loop
    w := public.check_pay_worker(v_id);
    delete from public.rest_day_swaps where worker_id = v_id and from_day = p_from;
    if p_to is not null then
      insert into public.rest_day_swaps (worker_id, from_day, to_day, saved_by_name) values (v_id, p_from, p_to, me);
    end if;
    v_log := v_log || jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name,
      'changes', jsonb_build_array(jsonb_build_object('field', 'rest_day', 'from', p_from, 'to', coalesce(p_to, p_from))));
  end loop;
  perform public.write_admin_log(auth.uid(), me, false, 'pay.rest_day', v_log, null);
end $$;

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['pay_rule_sets', 'pay_rule_versions', 'pay_items', 'worker_pay', 'worker_leave', 'rest_day_swaps'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.%I()))', t,
      case when t in ('worker_leave', 'rest_day_swaps') then 'is_admin' else 'can_see_pay' end);
  end loop;
  foreach t in array array['worker_pay', 'worker_leave', 'rest_day_swaps'] loop
    execute format('create policy "own companies only" on public.%I as restrictive for select to authenticated
      using ((select public.sees_all_companies()) or worker_id in (select id from public.workers))', t);
  end loop;
end $$;

revoke all on function public.can_see_pay(), public.leave_facts(uuid[]), public.check_pay_rules_admin(), public.pay_line_words(jsonb), public.check_pay_worker(uuid),
  public.pay_words(jsonb), public.save_pay_rules(jsonb, jsonb, date, text), public.set_pay_rules_active(uuid, boolean), public.delete_pay_rules(uuid, date),
  public.delete_pay_item(uuid), public.save_worker_pay(jsonb, text), public.delete_worker_pay(uuid), public.swap_rest_day(uuid[], date, date),
  public.decide_leave(uuid, boolean, text, int)
  from public, anon, authenticated, service_role;
grant execute on function public.can_see_pay(), public.leave_facts(uuid[]) to authenticated, service_role;
grant execute on function public.save_pay_rules(jsonb, jsonb, date, text), public.set_pay_rules_active(uuid, boolean), public.delete_pay_rules(uuid, date),
  public.delete_pay_item(uuid), public.save_worker_pay(jsonb, text), public.delete_worker_pay(uuid), public.swap_rest_day(uuid[], date, date),
  public.decide_leave(uuid, boolean, text, int)
  to authenticated;

-- ------------------------------------------------------------------ to start with

with base as (
  select '{"day_hours": 8, "week_hours": 44, "days_per_week": 6, "rest_day": "Sunday", "min_hours": null, "unpaid": "working days", "over_week": false,
    "pay_holidays": true, "pay_leave": true, "annual_first": 7, "annual_step": 1, "annual_max": 14, "sick_days": 14, "hospital_days": 60}'::jsonb as settings,
  '[
    {"name": "Normal time", "when": "Normal day", "from": 0, "to": 8, "pays": "times", "value": 1, "floor": null, "own": null},
    {"name": "Overtime", "when": "Normal day", "from": 8, "to": 10, "pays": "times", "value": 1.5, "floor": null, "own": "OT"},
    {"name": "Bonus", "when": "Normal day", "from": 10, "to": null, "pays": "times", "value": 1.5, "floor": null, "own": "Bonus"},
    {"name": "Rest day, up to half a day", "when": "Rest day", "from": 0, "to": 4, "pays": "times", "value": 2, "floor": 1, "own": "Rest day"},
    {"name": "Rest day, over half a day", "when": "Rest day", "from": 4, "to": null, "pays": "times", "value": 2, "floor": 2, "own": "Rest day"},
    {"name": "Public holiday worked", "when": "Public holiday", "from": 0, "to": null, "pays": "times", "value": 2, "floor": 2, "own": "Public holiday"}
  ]'::jsonb as hourly,
  -- The salary already pays for normal days, and for a public holiday itself.
  '[
    {"name": "Overtime", "when": "Normal day", "from": 8, "to": 10, "pays": "times", "value": 1.5, "floor": null, "own": "OT"},
    {"name": "Bonus", "when": "Normal day", "from": 10, "to": null, "pays": "times", "value": 1.5, "floor": null, "own": "Bonus"},
    {"name": "Rest day, up to half a day", "when": "Rest day", "from": 0, "to": 4, "pays": "times", "value": 2, "floor": 1, "own": "Rest day"},
    {"name": "Rest day, over half a day", "when": "Rest day", "from": 4, "to": null, "pays": "times", "value": 2, "floor": 2, "own": "Rest day"},
    {"name": "Public holiday worked", "when": "Public holiday", "from": 0, "to": 8, "pays": "times", "value": 1, "floor": 1, "own": "Public holiday"},
    {"name": "Public holiday overtime", "when": "Public holiday", "from": 8, "to": null, "pays": "times", "value": 1.5, "floor": null, "own": "OT"}
  ]'::jsonb as monthly
), made as (
  insert into public.pay_rule_sets (name, note, basis) values
    ('Hourly workers', 'Paid for the hours worked.', 'hour'),
    ('Hourly with minimum hours', 'Paid for the hours worked, or for the minimum hours of the month if that is more.', 'hour'),
    ('Monthly staff', 'A fixed salary, with overtime on top.', 'month')
  returning id, name, basis
)
insert into public.pay_rule_versions (set_id, from_date, settings, lines)
select made.id, '2026-12-01', case when name like '%minimum%' then settings || '{"min_hours": 208}' else settings end, case basis when 'month' then monthly else hourly end
from made, base;
