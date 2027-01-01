-- What the clients are charged, and what the boss's report is worked out from.
-- Safe to run while the earlier version of the app is still live.
--
-- Only Super Admins and Payroll admins can read any of it. Every change goes through a function here,
-- which checks who asks and writes it to the logs.

-- ------------------------------------------------------------------ the clients

create table public.clients (
  id uuid primary key default gen_random_uuid(),
  name text not null check (name = btrim(name) and name <> '' and length(name) <= 120),
  created_at timestamptz not null default clock_timestamp()
);
create unique index clients_name_idx on public.clients (lower(name));

-- Who is billed for a package. Not a column of packages, which every admin can read.
create table public.package_clients (
  package_id uuid primary key references public.packages (id) on delete cascade,
  client_id uuid not null references public.clients (id) on delete restrict
);
create index package_clients_client_idx on public.package_clients (client_id);

-- Dollars an hour, from a day on.
create table public.claim_rates (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  -- Empty: every package of the client.
  package_id uuid references public.packages (id) on delete restrict,
  -- Empty: every role without a rate of its own.
  role_id uuid references public.trades (id) on delete restrict,
  from_date date not null check (from_date >= '2026-12-01'),
  nt numeric(8, 2) not null check (nt >= 0),
  -- Empty: OT as NT, Bonus as OT, and a Sunday or public holiday as any other day.
  ot numeric(8, 2) check (ot >= 0),
  bonus numeric(8, 2) check (bonus >= 0),
  sunday numeric(8, 2) check (sunday >= 0),
  holiday numeric(8, 2) check (holiday >= 0),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  unique nulls not distinct (client_id, package_id, role_id, from_date)
);
create index claim_rates_package_idx on public.claim_rates (package_id);
create index claim_rates_role_idx on public.claim_rates (role_id);

-- ------------------------------------------------------------ the company's cost

-- Costs of a worker that are not on the payslip are pay items too, so they have the same screen, Excel file and start dates.
alter table public.pay_items drop constraint pay_items_kind_check;
alter table public.pay_items add constraint pay_items_kind_check check (kind in ('allowance', 'deduction', 'cost'));
insert into public.pay_items (name, kind, unit) values ('Levy', 'cost', 'month'), ('Dormitory cost', 'cost', 'month'), ('Insurance', 'cost', 'month')
on conflict do nothing;

-- ----------------------------------------------------------------------- changes

-- "Client A, Package P1, Welder"
create function public.claim_words(p_client uuid, p_package uuid, p_role uuid) returns text
language sql stable security definer set search_path = '' as $$
  select concat_ws(', ', (select name from public.clients where id = p_client),
    coalesce((select code from public.packages where id = p_package), 'all packages'), coalesce((select name from public.trades where id = p_role), 'all roles'));
$$;

-- Clients, the client of each package, and rates: all of it, or nothing. Packages and rates name their client,
-- so that a file can bring new ones. A client without an ID is new, unless the name is already there.
create function public.save_claims(p_clients jsonb, p_packages jsonb, p_rates jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  e jsonb;
  c public.clients;
  r public.claim_rates;
  v_client uuid;
  v_old text;
  v_fields text[] := array['nt', 'ot', 'bonus', 'sunday', 'holiday'];
  v_changes jsonb;
  v_log jsonb := '[]';
begin
  perform public.check_pay_rules_admin();
  for e in select * from jsonb_array_elements(p_clients) loop
    select * into c from public.clients where id = (e ->> 'id')::uuid or (e ->> 'id' is null and lower(name) = lower(e ->> 'name')) for update;
    if not found then
      if e ->> 'id' is not null then raise exception 'A client was deleted. Refresh the page.'; end if;
      insert into public.clients (name) values (e ->> 'name');
      v_log := v_log || jsonb_build_object('about', 'New client ' || (e ->> 'name'), 'changes', '[]'::jsonb);
    elsif e ->> 'id' is not null and c.name <> e ->> 'name' then
      update public.clients set name = e ->> 'name' where id = c.id;
      v_log := v_log || jsonb_build_object('about', c.name, 'changes', public.log_diff(to_jsonb(c), e, array['name']));
    end if;
  end loop;

  for e in select * from jsonb_array_elements(p_packages) loop
    if not exists (select 1 from public.packages where id = (e ->> 'package_id')::uuid) then raise exception 'A package was deleted. Refresh the page.'; end if;
    v_client := (select id from public.clients where lower(name) = lower(e ->> 'client'));
    if v_client is null and e ->> 'client' is not null then raise exception 'There is no client %.', e ->> 'client'; end if;
    v_old := (select k.name from public.package_clients p join public.clients k on k.id = p.client_id where p.package_id = (e ->> 'package_id')::uuid);
    if v_client is null then
      delete from public.package_clients where package_id = (e ->> 'package_id')::uuid;
    else
      insert into public.package_clients values ((e ->> 'package_id')::uuid, v_client) on conflict (package_id) do update set client_id = excluded.client_id;
    end if;
    v_changes := public.log_diff(jsonb_build_object('client', v_old), jsonb_build_object('client', (select name from public.clients where id = v_client)), array['client']);
    if v_changes <> '[]' then
      v_log := v_log || jsonb_build_object('about', 'Package ' || (select code from public.packages where id = (e ->> 'package_id')::uuid), 'changes', v_changes);
    end if;
  end loop;

  for e in select * from jsonb_array_elements(p_rates) loop
    v_client := (select id from public.clients where lower(name) = lower(e ->> 'client'));
    if v_client is null then raise exception 'There is no client %.', e ->> 'client'; end if;
    select * into r from public.claim_rates
    where client_id = v_client and package_id is not distinct from (e ->> 'package_id')::uuid and role_id is not distinct from (e ->> 'role_id')::uuid and from_date <= (e ->> 'from_date')::date
    order by from_date desc limit 1;
    -- Against what was in force on that day, so that a rate that says the same again is not saved.
    v_changes := public.log_diff(case when r.id is null then '{}' else to_jsonb(r) end, e, v_fields);
    if v_changes <> '[]' then
      insert into public.claim_rates (client_id, package_id, role_id, from_date, nt, ot, bonus, sunday, holiday, saved_by_name)
      values (v_client, (e ->> 'package_id')::uuid, (e ->> 'role_id')::uuid, (e ->> 'from_date')::date, (e ->> 'nt')::numeric, (e ->> 'ot')::numeric, (e ->> 'bonus')::numeric,
        (e ->> 'sunday')::numeric, (e ->> 'holiday')::numeric, me)
      on conflict (client_id, package_id, role_id, from_date) do update set nt = excluded.nt, ot = excluded.ot, bonus = excluded.bonus, sunday = excluded.sunday,
        holiday = excluded.holiday, saved_by_name = excluded.saved_by_name, saved_at = now();
      v_log := v_log || jsonb_build_object('about', public.claim_words(v_client, (e ->> 'package_id')::uuid, (e ->> 'role_id')::uuid),
        'days', jsonb_build_array(e -> 'from_date'), 'changes', v_changes);
    end if;
  end loop;
  if v_log <> '[]' then
    perform public.write_admin_log(auth.uid(), me, false, 'claims.saved', v_log, null);
  end if;
  return jsonb_array_length(v_log);
end $$;

create function public.delete_claim_rate(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  r public.claim_rates;
begin
  perform public.check_pay_rules_admin();
  delete from public.claim_rates where id = p_id returning * into r;
  if r.id is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'claims.deleted', jsonb_build_array(jsonb_build_object(
    'about', public.claim_words(r.client_id, r.package_id, r.role_id), 'days', jsonb_build_array(r.from_date), 'changes', public.log_diff(to_jsonb(r), '{}', array['nt', 'ot', 'bonus', 'sunday', 'holiday']))), null);
end $$;

create function public.delete_client(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  if exists (select 1 from public.package_clients where client_id = p_id) or exists (select 1 from public.claim_rates where client_id = p_id) then
    raise exception 'This client still has packages or claim rates. Take those away first.';
  end if;
  delete from public.clients where id = p_id returning name into v_name;
  if v_name is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'claims.deleted', jsonb_build_array(jsonb_build_object('about', 'Client ' || v_name)), null);
end $$;

-- The role that is claimed for records of one day. It is the role of the record itself, as an admin confirms it in the roster.
create function public.set_claim_role(p_logs uuid[], p_role uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  v_role text := (select name from public.trades where id = p_role);
  l public.attendance_logs;
  w public.workers;
  v_log jsonb := '[]';
begin
  if v_role is null then raise exception 'Choose the role.'; end if;
  for l in select * from public.attendance_logs where id = any (p_logs) order by clock_in_at for update loop
    w := public.check_pay_worker(l.worker_id);
    if coalesce(l.role, l.trade) is distinct from v_role then
      update public.attendance_logs set role = v_role, role_confirmed_at = now(), role_confirmed_by_name = me where id = l.id;
      v_log := v_log || jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'days', jsonb_build_array(l.attendance_date),
        'changes', jsonb_build_array(jsonb_build_object('field', 'role', 'from', coalesce(l.role, l.trade), 'to', v_role)));
    end if;
  end loop;
  if v_log <> '[]' then
    perform public.write_admin_log(auth.uid(), me, false, 'claims.role', v_log, null);
  elsif not coalesce(public.can_see_pay(), false) then
    raise exception 'Only Super Admins and Payroll admins can do this.' using errcode = '42501';
  end if;
end $$;

-- Two names for one trade: the claim rates follow the one that stays. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.merge_trades(uuid, uuid)'::regprocedure);
  v_new text := replace(v_old, 'delete from public.trades where id = p_from;',
    'delete from public.claim_rates a using public.claim_rates b
  where a.role_id = p_from and b.role_id = p_into and a.client_id = b.client_id and a.package_id is not distinct from b.package_id and a.from_date = b.from_date;
  update public.claim_rates set role_id = p_into where role_id = p_from;
  delete from public.trades where id = p_from;');
begin
  if v_new = v_old then raise exception 'merge_trades has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- -------------------------------------------------------------------- the report

-- Everyone's timecard days of a month, with the package, role and hours of each record. It follows the timecards, so an
-- admin gets their own workers only, and approved months stay as they were approved.
create function public.claim_month(p_month date)
returns table (id uuid, worker_code text, worker_name text, company text, is_active boolean, days jsonb)
language sql stable set search_path = '' as $$
  with cards as materialized (
    select t.* from public.timecards(p_month) t where (select public.can_see_pay())
  ), found as (
    select c.id, d.value as d, x.value as r, x.ordinality as place, l.package_id, coalesce(l.role, l.trade) as role
    from cards c
    cross join lateral jsonb_array_elements(c.days) d
    left join lateral jsonb_array_elements(d.value -> 'records') with ordinality x on true
    left join public.attendance_logs l on l.id = (x.value ->> 'id')::uuid
  ), by_day as (
    select f.id, f.d ->> 'day' as day, f.d as d,
      coalesce(jsonb_agg(jsonb_build_object(
        'id', f.r -> 'id', 'package_id', f.package_id, 'role', f.role, 'night', f.r ->> 'shift' = 'Night',
        'hours', round(greatest(0, extract(epoch from coalesce(f.r ->> 'counts_until', f.r ->> 'out')::timestamptz - (f.r ->> 'counts_from')::timestamptz) / 3600), 3)
      ) order by f.place) filter (where f.r is not null), '[]') as records
    from found f group by f.id, f.d
  )
  select c.id, c.worker_code, c.worker_name, coalesce(c.payout_company, c.wp_company), w.is_active,
    coalesce((select jsonb_agg(jsonb_build_object('day', b.day, 'state', b.d -> 'state', 'nt', b.d -> 'nt', 'ot', b.d -> 'ot', 'bonus', b.d -> 'bonus', 'other', b.d -> 'other', 'records', b.records) order by b.day)
      from by_day b where b.id = c.id), '[]')
  from cards c join public.workers w on w.id = c.id
$$;

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['clients', 'package_clients', 'claim_rates'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.can_see_pay()))', t);
  end loop;
end $$;

revoke all on function public.claim_words(uuid, uuid, uuid), public.save_claims(jsonb, jsonb, jsonb), public.delete_claim_rate(uuid), public.delete_client(uuid),
  public.set_claim_role(uuid[], uuid), public.claim_month(date)
  from public, anon, authenticated, service_role;
grant execute on function public.save_claims(jsonb, jsonb, jsonb), public.delete_claim_rate(uuid), public.delete_client(uuid), public.set_claim_role(uuid[], uuid), public.claim_month(date)
  to authenticated;
