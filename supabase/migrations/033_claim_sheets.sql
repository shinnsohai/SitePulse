-- Claim sheets: a quotation or order of a client, with a price for each role by the man-day, hour or month,
-- and charges without a worker. They take the place of the hourly claim rates, which are copied here.
-- Safe to run while the earlier version of the app is still live: it keeps its own tables.

create table public.claim_sheets (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients (id) on delete restrict,
  name text not null check (name = btrim(name) and name <> '' and length(name) <= 120),
  created_at timestamptz not null default clock_timestamp()
);
create unique index claim_sheets_name_idx on public.claim_sheets (lower(name));
create index claim_sheets_client_idx on public.claim_sheets (client_id);

-- A package is claimed on one sheet. Several packages can share it.
create table public.claim_sheet_packages (
  package_id uuid primary key references public.packages (id) on delete cascade,
  sheet_id uuid not null references public.claim_sheets (id) on delete cascade
);
create index claim_sheet_packages_sheet_idx on public.claim_sheet_packages (sheet_id);

create table public.claim_lines (
  id uuid primary key default gen_random_uuid(),
  -- The order on the sheet.
  place bigint generated always as identity,
  sheet_id uuid not null references public.claim_sheets (id) on delete cascade,
  -- Empty: every role without a line of its own, or a charge without a worker.
  role_id uuid references public.trades (id) on delete restrict,
  -- What the claim calls it. Empty: the name of the role.
  name text check (name = btrim(name) and name <> '' and length(name) <= 200),
  basis text not null check (basis in ('day', 'hour', 'month', 'fixed')),
  price numeric(12, 4) not null check (price >= 0),
  -- The hours of one man-day. Hours after them are overtime.
  day_hours numeric(4, 2) not null default 8 check (day_hours > 0 and day_hours <= 24),
  -- A monthly price is claimed by the day: divided by this. Empty: by the working days of that month.
  month_days numeric(4, 2) check (month_days > 0 and month_days <= 31),
  -- Dollars an hour. Empty: the same as a normal hour.
  ot_price numeric(12, 4) check (ot_price >= 0),
  -- Times the normal price, for all hours of the day or night. Empty: no difference.
  sunday_times numeric(9, 6) check (sunday_times > 0),
  holiday_times numeric(9, 6) check (holiday_times > 0),
  night_times numeric(9, 6) check (night_times > 0),
  night_from text check (night_from ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  night_to text check (night_to ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  -- The item numbers of the client, and what was ordered. Used before: what was claimed before Site Pulse.
  code text check (length(code) <= 60),
  ot_code text check (length(ot_code) <= 60),
  ordered numeric(14, 4) check (ordered >= 0),
  ot_ordered numeric(14, 4) check (ot_ordered >= 0),
  used_before numeric(14, 4) not null default 0 check (used_before >= 0),
  ot_used_before numeric(14, 4) not null default 0 check (ot_used_before >= 0),
  from_date date not null,
  to_date date check (to_date >= from_date),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  check ((night_times is null) = (night_from is null) and (night_times is null) = (night_to is null) and night_from is distinct from coalesce(night_to, '')),
  check (basis <> 'fixed' or (name is not null and role_id is null))
);
create unique index claim_lines_role_idx on public.claim_lines (sheet_id, role_id, from_date) nulls not distinct where basis <> 'fixed';
create unique index claim_lines_fixed_idx on public.claim_lines (sheet_id, lower(name), from_date) where basis = 'fixed';
create index claim_lines_trade_idx on public.claim_lines (role_id);

-- ------------------------------------------------------- what was there already

-- Packages with rates of their own get their own sheet. The others of a client share one.
with own as (
  select distinct package_id from public.claim_rates where package_id is not null
), wanted as (
  select distinct pc.client_id, k.name || ', ' || p.code as name
  from public.package_clients pc join own using (package_id) join public.packages p on p.id = pc.package_id join public.clients k on k.id = pc.client_id
  union
  select k.id, k.name from public.clients k
  where exists (select 1 from public.package_clients pc where pc.client_id = k.id and pc.package_id not in (select package_id from own))
    or exists (select 1 from public.claim_rates r where r.client_id = k.id and r.package_id is null)
)
insert into public.claim_sheets (client_id, name) select client_id, left(name, 120) from wanted order by name;

insert into public.claim_sheet_packages (package_id, sheet_id)
select pc.package_id, s.id
from public.package_clients pc
join public.packages p on p.id = pc.package_id
join public.clients k on k.id = pc.client_id
join public.claim_sheets s on s.client_id = k.id
  and s.name = left(case when exists (select 1 from public.claim_rates r where r.package_id = pc.package_id) then k.name || ', ' || p.code else k.name end, 120);

insert into public.claim_lines (sheet_id, role_id, basis, price, ot_price, sunday_times, holiday_times, from_date, saved_by_name, saved_at)
select s.id, r.role_id, 'hour', r.nt, r.ot, nullif(r.sunday, 0) / nullif(r.nt, 0), nullif(r.holiday, 0) / nullif(r.nt, 0), r.from_date, r.saved_by_name, r.saved_at
from public.claim_sheets s
join public.clients k on k.id = s.client_id
join public.claim_rates r on r.client_id = s.client_id
left join lateral (select x.package_id from public.claim_sheet_packages x where x.sheet_id = s.id and s.name <> k.name limit 1) own on true
where r.package_id is not distinct from own.package_id
  -- A rate for all packages counts on a package's own sheet until that package has one for the role.
  or (r.package_id is null and not exists (
    select 1 from public.claim_rates o where o.client_id = r.client_id and o.package_id = own.package_id and o.role_id is not distinct from r.role_id and o.from_date <= r.from_date))
order by r.saved_at;

-- The old rates are only there for the earlier version of the app, so they no longer hold anything back.
alter table public.package_clients drop constraint package_clients_client_id_fkey,
  add constraint package_clients_client_id_fkey foreign key (client_id) references public.clients (id) on delete cascade;
alter table public.claim_rates drop constraint claim_rates_client_id_fkey, drop constraint claim_rates_package_id_fkey, drop constraint claim_rates_role_id_fkey,
  add constraint claim_rates_client_id_fkey foreign key (client_id) references public.clients (id) on delete cascade,
  add constraint claim_rates_package_id_fkey foreign key (package_id) references public.packages (id) on delete cascade,
  add constraint claim_rates_role_id_fkey foreign key (role_id) references public.trades (id) on delete cascade;

-- ----------------------------------------------------------------------- changes

-- "ABC-02, Plumber"
create function public.claim_line_words(l public.claim_lines) returns text
language sql stable security definer set search_path = '' as $$
  select concat_ws(', ', (select name from public.claim_sheets where id = l.sheet_id),
    coalesce(l.name, (select name from public.trades where id = l.role_id), 'other roles'));
$$;

-- Clients, sheets, the sheet of each package, and lines: all of it, or nothing. Sheets name their client, and packages and
-- lines their sheet, so that a file can bring new ones. What has an ID is changed, the rest is new.
create function public.save_claim_sheets(p_clients jsonb, p_sheets jsonb, p_packages jsonb, p_lines jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  e jsonb;
  s public.claim_sheets;
  l public.claim_lines;
  n public.claim_lines;
  v_id uuid;
  v_old text;
  v_new text;
  v_fields text[] := array['role', 'name', 'basis', 'price', 'day_hours', 'month_days', 'ot_price', 'sunday_times', 'holiday_times', 'night_times', 'night_from', 'night_to',
    'code', 'ot_code', 'ordered', 'ot_ordered', 'used_before', 'ot_used_before', 'from_date', 'to_date'];
  v_changes jsonb;
  v_log jsonb := '[]';
begin
  perform public.check_pay_rules_admin();
  if p_clients <> '[]' then perform public.save_claims(p_clients, '[]', '[]'); end if;

  for e in select * from jsonb_array_elements(p_sheets) loop
    v_id := (select id from public.clients where lower(name) = lower(e ->> 'client'));
    if v_id is null then raise exception 'There is no client %.', e ->> 'client'; end if;
    v_new := (select name from public.clients where id = v_id);
    if e ->> 'id' is null then
      insert into public.claim_sheets (client_id, name) values (v_id, e ->> 'name');
      v_log := v_log || jsonb_build_object('about', 'New claim sheet ' || (e ->> 'name'), 'changes', public.log_diff('{}', jsonb_build_object('client', v_new), array['client']));
    else
      select * into s from public.claim_sheets where id = (e ->> 'id')::uuid for update;
      if not found then raise exception 'A claim sheet was deleted. Refresh the page.'; end if;
      v_old := (select name from public.clients where id = s.client_id);
      v_changes := public.log_diff(jsonb_build_object('name', s.name, 'client', v_old), jsonb_build_object('name', e ->> 'name', 'client', v_new), array['name', 'client']);
      if v_changes <> '[]' then
        update public.claim_sheets set name = e ->> 'name', client_id = v_id where id = s.id;
        v_log := v_log || jsonb_build_object('about', s.name, 'changes', v_changes);
      end if;
    end if;
  end loop;

  for e in select * from jsonb_array_elements(p_packages) loop
    if not exists (select 1 from public.packages where id = (e ->> 'package_id')::uuid) then raise exception 'A package was deleted. Refresh the page.'; end if;
    v_id := (select id from public.claim_sheets where lower(name) = lower(e ->> 'sheet'));
    if v_id is null and e ->> 'sheet' is not null then raise exception 'There is no claim sheet %.', e ->> 'sheet'; end if;
    v_old := (select k.name from public.claim_sheet_packages p join public.claim_sheets k on k.id = p.sheet_id where p.package_id = (e ->> 'package_id')::uuid);
    if v_id is null then
      delete from public.claim_sheet_packages where package_id = (e ->> 'package_id')::uuid;
    else
      insert into public.claim_sheet_packages values ((e ->> 'package_id')::uuid, v_id) on conflict (package_id) do update set sheet_id = excluded.sheet_id;
    end if;
    v_changes := public.log_diff(jsonb_build_object('claim_sheet', v_old), jsonb_build_object('claim_sheet', (select name from public.claim_sheets where id = v_id)), array['claim_sheet']);
    if v_changes <> '[]' then
      v_log := v_log || jsonb_build_object('about', 'Package ' || (select code from public.packages where id = (e ->> 'package_id')::uuid), 'changes', v_changes);
    end if;
  end loop;

  for e in select * from jsonb_array_elements(p_lines) loop
    v_id := (select id from public.claim_sheets where lower(name) = lower(e ->> 'sheet'));
    if v_id is null then raise exception 'There is no claim sheet %.', e ->> 'sheet'; end if;
    l := null;
    if e ->> 'id' is not null then
      select * into l from public.claim_lines where id = (e ->> 'id')::uuid and sheet_id = v_id for update;
      if not found then raise exception 'A line of a claim sheet was deleted. Refresh the page.'; end if;
    end if;
    n := jsonb_populate_record(null::public.claim_lines, e - 'sheet' || jsonb_build_object('sheet_id', v_id));
    v_changes := public.log_diff(
      case when l.id is null then '{}' else to_jsonb(l) || jsonb_build_object('role', (select name from public.trades where id = l.role_id)) end,
      to_jsonb(n) || jsonb_build_object('role', (select name from public.trades where id = n.role_id)), v_fields);
    continue when v_changes = '[]';
    if l.id is null then
      insert into public.claim_lines (sheet_id, role_id, name, basis, price, day_hours, month_days, ot_price, sunday_times, holiday_times, night_times, night_from, night_to,
        code, ot_code, ordered, ot_ordered, used_before, ot_used_before, from_date, to_date, saved_by_name)
      values (v_id, n.role_id, n.name, n.basis, n.price, n.day_hours, n.month_days, n.ot_price, n.sunday_times, n.holiday_times, n.night_times, n.night_from, n.night_to,
        n.code, n.ot_code, n.ordered, n.ot_ordered, n.used_before, n.ot_used_before, n.from_date, n.to_date, me);
    else
      update public.claim_lines set role_id = n.role_id, name = n.name, basis = n.basis, price = n.price, day_hours = n.day_hours, month_days = n.month_days, ot_price = n.ot_price,
        sunday_times = n.sunday_times, holiday_times = n.holiday_times, night_times = n.night_times, night_from = n.night_from, night_to = n.night_to, code = n.code, ot_code = n.ot_code,
        ordered = n.ordered, ot_ordered = n.ot_ordered, used_before = n.used_before, ot_used_before = n.ot_used_before, from_date = n.from_date, to_date = n.to_date,
        saved_by_name = me, saved_at = now()
      where id = l.id;
    end if;
    v_log := v_log || jsonb_build_object('about', public.claim_line_words(n), 'days', jsonb_build_array(n.from_date), 'changes', v_changes);
  end loop;
  if v_log <> '[]' then
    perform public.write_admin_log(auth.uid(), me, false, 'claims.saved', v_log, null);
  end if;
  return jsonb_array_length(v_log);
end $$;

create function public.delete_claim_line(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.claim_lines;
  v_about text;
begin
  perform public.check_pay_rules_admin();
  select * into l from public.claim_lines where id = p_id;
  if l.id is null then return; end if;
  v_about := public.claim_line_words(l);
  delete from public.claim_lines where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'claims.deleted', jsonb_build_array(jsonb_build_object(
    'about', v_about, 'days', jsonb_build_array(l.from_date), 'changes', public.log_diff(to_jsonb(l), '{}', array['basis', 'price', 'ot_price', 'ordered', 'ot_ordered']))), null);
end $$;

create function public.delete_claim_sheet(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  delete from public.claim_sheets where id = p_id returning name into v_name;
  if v_name is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'claims.deleted', jsonb_build_array(jsonb_build_object('about', 'Claim sheet ' || v_name)), null);
end $$;

create or replace function public.delete_client(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  if exists (select 1 from public.claim_sheets where client_id = p_id) then
    raise exception 'This client still has claim sheets. Delete those first.';
  end if;
  delete from public.clients where id = p_id returning name into v_name;
  if v_name is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'claims.deleted', jsonb_build_array(jsonb_build_object('about', 'Client ' || v_name)), null);
end $$;

-- Two names for one trade: the lines follow the one that stays. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.merge_trades(uuid, uuid)'::regprocedure);
  v_new text := replace(v_old, 'delete from public.trades where id = p_from;',
    'delete from public.claim_lines a using public.claim_lines b
  where a.role_id = p_from and b.role_id = p_into and a.sheet_id = b.sheet_id and a.from_date = b.from_date and a.basis <> ''fixed'';
  update public.claim_lines set role_id = p_into where role_id = p_from;
  delete from public.trades where id = p_from;');
begin
  if v_new = v_old then raise exception 'merge_trades has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- --------------------------------------------------------------------- the hours

-- As before, and now each record also says when its hours start and end, for the night price.
do $$
declare
  v_old text := pg_get_functiondef('public.claim_month(date)'::regprocedure);
  v_new text := replace(v_old, '''night'', f.r ->> ''shift'' = ''Night'',',
    '''night'', f.r ->> ''shift'' = ''Night'', ''from'', f.r -> ''counts_from'', ''until'', coalesce(f.r -> ''counts_until'', f.r -> ''out''),');
begin
  if v_new = v_old then raise exception 'claim_month has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- The hours of a month without the names: days that are the same for several workers come once, with how many they are.
-- This is what the quantities used so far are added up from.
create function public.claim_use(p_month date) returns table (id text, workers int, day jsonb)
language sql stable set search_path = '' as $$
  with each as (
    select d.value - 'records' || jsonb_build_object('records', (select jsonb_agg(r.value - 'id' order by r.ordinality) from jsonb_array_elements(d.value -> 'records') with ordinality r)) as day
    from public.claim_month(p_month) c cross join lateral jsonb_array_elements(c.days) d
    where d.value -> 'records' <> '[]'
  )
  select md5(e.day::text), count(*)::int, e.day from each e group by e.day
$$;

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['claim_sheets', 'claim_sheet_packages', 'claim_lines'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.can_see_pay()))', t);
  end loop;
end $$;

revoke all on function public.claim_line_words(public.claim_lines), public.save_claim_sheets(jsonb, jsonb, jsonb, jsonb), public.delete_claim_line(uuid), public.delete_claim_sheet(uuid), public.claim_use(date)
  from public, anon, authenticated, service_role;
grant execute on function public.save_claim_sheets(jsonb, jsonb, jsonb, jsonb), public.delete_claim_line(uuid), public.delete_claim_sheet(uuid), public.claim_use(date)
  to authenticated;
