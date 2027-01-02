-- Subcontractors: companies whose workers are paid by the company, with prices like those of a claim sheet,
-- and the bill they send each month. Claims are now only for admins who look after all companies.
-- Safe to run while the earlier version of the app is still live.

alter table public.companies add column is_subcontractor boolean not null default false;

create table public.sub_lines (
  id uuid primary key default gen_random_uuid(),
  place bigint generated always as identity,
  company_id uuid not null references public.companies (id) on delete restrict,
  -- One of the two, or neither: every role and worker without a line of their own, or a charge without a worker.
  role_id uuid references public.trades (id) on delete restrict,
  worker_id uuid references public.workers (id) on delete cascade,
  name text check (name = btrim(name) and name <> '' and length(name) <= 200),
  -- These mean the same as in claim_lines.
  basis text not null check (basis in ('day', 'hour', 'month', 'fixed')),
  price numeric(12, 4) not null check (price >= 0),
  day_hours numeric(4, 2) not null default 8 check (day_hours > 0 and day_hours <= 24),
  month_days numeric(4, 2) check (month_days > 0 and month_days <= 31),
  ot_price numeric(12, 4) check (ot_price >= 0),
  sunday_times numeric(9, 6) check (sunday_times > 0),
  holiday_times numeric(9, 6) check (holiday_times > 0),
  night_times numeric(9, 6) check (night_times > 0),
  night_from text check (night_from ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  night_to text check (night_to ~ '^([01]\d|2[0-3]):[0-5]\d$'),
  from_date date not null,
  to_date date check (to_date >= from_date),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  check ((night_times is null) = (night_from is null) and (night_times is null) = (night_to is null) and night_from is distinct from coalesce(night_to, '')),
  check (role_id is null or worker_id is null),
  check (basis <> 'fixed' or (name is not null and role_id is null and worker_id is null))
);
create unique index sub_lines_role_idx on public.sub_lines (company_id, role_id, worker_id, from_date) nulls not distinct where basis <> 'fixed';
create unique index sub_lines_fixed_idx on public.sub_lines (company_id, lower(name), from_date) where basis = 'fixed';
create index sub_lines_trade_idx on public.sub_lines (role_id);
create index sub_lines_worker_idx on public.sub_lines (worker_id);

-- What the subcontractor asks for a month, to compare with the timecards. Before GST.
create table public.sub_bills (
  company_id uuid not null references public.companies (id) on delete restrict,
  month date not null check (month = date_trunc('month', month)::date and month >= '2026-12-01'),
  number text check (length(number) <= 60),
  amount numeric(14, 2) not null check (amount >= 0),
  note text check (length(note) <= 300),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  primary key (company_id, month)
);

-- ----------------------------------------------------------------------- changes

-- "Delta Works, Plumber"
create function public.sub_line_words(l public.sub_lines) returns text
language sql stable security definer set search_path = '' as $$
  select concat_ws(', ', (select name from public.companies where id = l.company_id),
    coalesce(l.name, (select full_name || ' (' || worker_code || ')' from public.workers where id = l.worker_id), (select name from public.trades where id = l.role_id), 'other roles'));
$$;

create function public.set_subcontractor(p_company uuid, p_on boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  select name into v_name from public.companies where id = p_company and is_subcontractor <> p_on for update;
  if v_name is null then return; end if;
  update public.companies set is_subcontractor = p_on where id = p_company;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'subs.saved', jsonb_build_array(jsonb_build_object(
    'about', v_name, 'changes', public.log_diff(jsonb_build_object('is_subcontractor', not p_on), jsonb_build_object('is_subcontractor', p_on), array['is_subcontractor']))), null);
end $$;

-- Prices of subcontractors, by the name of the company: all of them, or nothing. What has an ID is changed, the rest is new.
create function public.save_sub_lines(p_lines jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  e jsonb;
  c public.companies;
  l public.sub_lines;
  n public.sub_lines;
  v_fields text[] := array['role', 'worker', 'name', 'basis', 'price', 'day_hours', 'month_days', 'ot_price', 'sunday_times', 'holiday_times', 'night_times', 'night_from', 'night_to', 'from_date', 'to_date'];
  v_changes jsonb;
  v_log jsonb := '[]';
begin
  perform public.check_pay_rules_admin();
  for e in select * from jsonb_array_elements(p_lines) loop
    select * into c from public.companies where lower(name) = lower(e ->> 'sheet');
    if c.id is null then raise exception 'There is no company %.', e ->> 'sheet'; end if;
    if not c.is_subcontractor then raise exception '% is not a subcontractor.', c.name; end if;
    l := null;
    if e ->> 'id' is not null then
      select * into l from public.sub_lines where id = (e ->> 'id')::uuid and company_id = c.id for update;
      if not found then raise exception 'A price was deleted. Refresh the page.'; end if;
    end if;
    n := jsonb_populate_record(null::public.sub_lines, e || jsonb_build_object('company_id', c.id));
    v_changes := public.log_diff(
      case when l.id is null then '{}' else to_jsonb(l) || jsonb_build_object('role', (select name from public.trades where id = l.role_id), 'worker', (select full_name from public.workers where id = l.worker_id)) end,
      to_jsonb(n) || jsonb_build_object('role', (select name from public.trades where id = n.role_id), 'worker', (select full_name from public.workers where id = n.worker_id)), v_fields);
    continue when v_changes = '[]';
    if l.id is null then
      insert into public.sub_lines (company_id, role_id, worker_id, name, basis, price, day_hours, month_days, ot_price, sunday_times, holiday_times, night_times, night_from, night_to, from_date, to_date, saved_by_name)
      values (c.id, n.role_id, n.worker_id, n.name, n.basis, n.price, n.day_hours, n.month_days, n.ot_price, n.sunday_times, n.holiday_times, n.night_times, n.night_from, n.night_to, n.from_date, n.to_date, me);
    else
      update public.sub_lines set role_id = n.role_id, worker_id = n.worker_id, name = n.name, basis = n.basis, price = n.price, day_hours = n.day_hours, month_days = n.month_days, ot_price = n.ot_price,
        sunday_times = n.sunday_times, holiday_times = n.holiday_times, night_times = n.night_times, night_from = n.night_from, night_to = n.night_to, from_date = n.from_date, to_date = n.to_date,
        saved_by_name = me, saved_at = now()
      where id = l.id;
    end if;
    v_log := v_log || jsonb_build_object('about', public.sub_line_words(n), 'days', jsonb_build_array(n.from_date), 'changes', v_changes);
  end loop;
  if v_log <> '[]' then
    perform public.write_admin_log(auth.uid(), me, false, 'subs.saved', v_log, null);
  end if;
  return jsonb_array_length(v_log);
end $$;

create function public.delete_sub_line(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.sub_lines;
  v_about text;
begin
  perform public.check_pay_rules_admin();
  select * into l from public.sub_lines where id = p_id;
  if l.id is null then return; end if;
  v_about := public.sub_line_words(l);
  delete from public.sub_lines where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'subs.deleted', jsonb_build_array(jsonb_build_object(
    'about', v_about, 'days', jsonb_build_array(l.from_date), 'changes', public.log_diff(to_jsonb(l), '{}', array['basis', 'price', 'ot_price']))), null);
end $$;

-- The bill of a month. Without an amount it is taken away.
create function public.save_sub_bill(p_company uuid, p_month date, p_number text, p_amount numeric, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  v_old public.sub_bills;
  v_new jsonb := case when p_amount is null then '{}' else jsonb_build_object('number', nullif(btrim(p_number), ''), 'amount', round(p_amount, 2), 'note', nullif(btrim(p_note), '')) end;
  v_changes jsonb;
begin
  perform public.check_pay_rules_admin();
  if not exists (select 1 from public.companies where id = p_company and is_subcontractor) then raise exception 'This company is not a subcontractor.'; end if;
  select * into v_old from public.sub_bills where company_id = p_company and month = p_month for update;
  v_changes := public.log_diff(case when v_old.company_id is null then '{}' else to_jsonb(v_old) end, v_new, array['number', 'amount', 'note']);
  if v_changes = '[]' then return; end if;
  if p_amount is null then
    delete from public.sub_bills where company_id = p_company and month = p_month;
  else
    insert into public.sub_bills (company_id, month, number, amount, note, saved_by_name) values (p_company, p_month, v_new ->> 'number', p_amount, v_new ->> 'note', me)
    on conflict (company_id, month) do update set number = excluded.number, amount = excluded.amount, note = excluded.note, saved_by_name = me, saved_at = now();
  end if;
  perform public.write_admin_log(auth.uid(), me, false, 'subs.bill', jsonb_build_array(jsonb_build_object(
    'about', (select name from public.companies where id = p_company), 'month', p_month, 'changes', v_changes)), null);
end $$;

-- Two names for one trade: the prices follow the one that stays. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.merge_trades(uuid, uuid)'::regprocedure);
  v_new text := replace(v_old, 'delete from public.trades where id = p_from;',
    'delete from public.sub_lines a using public.sub_lines b
  where a.role_id = p_from and b.role_id = p_into and a.company_id = b.company_id and a.from_date = b.from_date;
  update public.sub_lines set role_id = p_into where role_id = p_from;
  delete from public.trades where id = p_from;');
begin
  if v_new = v_old then raise exception 'merge_trades has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- ------------------------------------------------------------------------ access

-- What clients and subcontractors pay and get is for admins who see every worker.
create function public.sees_money() returns boolean
language sql stable security definer set search_path = '' as $$
  select coalesce(public.can_see_pay() and public.sees_all_companies(), false)
$$;

do $$
declare
  t text;
begin
  foreach t in array array['sub_lines', 'sub_bills'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.sees_money()))', t);
  end loop;
  -- Every table with a worker in it also has a rule that nothing else can widen.
  create policy "only for admins of all companies" on public.sub_lines as restrictive to authenticated using ((select public.sees_all_companies()));
  foreach t in array array['clients', 'package_clients', 'claim_rates', 'claim_sheets', 'claim_sheet_packages', 'claim_lines'] loop
    execute format('alter policy "admins read" on public.%I using ((select public.sees_money()))', t);
  end loop;
end $$;

revoke all on function public.sub_line_words(public.sub_lines), public.set_subcontractor(uuid, boolean), public.save_sub_lines(jsonb), public.delete_sub_line(uuid),
  public.save_sub_bill(uuid, date, text, numeric, text), public.sees_money()
  from public, anon, authenticated, service_role;
grant execute on function public.set_subcontractor(uuid, boolean), public.save_sub_lines(jsonb), public.delete_sub_line(uuid), public.save_sub_bill(uuid, date, text, numeric, text), public.sees_money()
  to authenticated;
