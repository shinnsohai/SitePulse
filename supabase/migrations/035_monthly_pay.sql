-- The monthly pay of own workers: cost groups, the last day of work, course and downtime days, and what is added to or
-- taken off one month. It only adds to what is there. The one thing it changes is that Saturdays get 4 normal hours in
-- the pay rules.

-- ------------------------------------------------------------------- cost groups

-- What workers of one kind cost the company each month, such as "R1, dormitory".
create table public.cost_groups (
  id uuid primary key default gen_random_uuid(),
  name text not null check (btrim(name) <> '' and length(name) <= 80),
  created_at timestamptz not null default now()
);
create unique index cost_groups_name_idx on public.cost_groups (lower(name));
-- Dollars by the ID of a pay item of the kind "cost", from a day on. The months before keep the old amounts.
create table public.cost_group_amounts (
  id uuid primary key default gen_random_uuid(),
  group_id uuid not null references public.cost_groups (id) on delete cascade,
  from_date date not null check (from_date >= '2026-12-01'),
  items jsonb not null check (jsonb_typeof(items) = 'object'),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  unique (group_id, from_date)
);
alter table public.worker_pay add column group_id uuid references public.cost_groups (id) on delete restrict;
create index worker_pay_group_idx on public.worker_pay (group_id);

insert into public.pay_items (name, kind, unit) values ('Transport cost', 'cost', 'month'), ('CPF by the company', 'cost', 'month')
on conflict do nothing;

-- A pay item that a group uses stays what it is.
create function public.keep_group_items() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (tg_op = 'DELETE' or (old.kind, old.unit) is distinct from (new.kind, new.unit)) and exists (select 1 from public.cost_group_amounts where items ? old.id::text) then
    raise exception '% is used in a cost group, so it stays as it is. Switch it off instead.', old.name;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger keep_group_items before delete or update on public.pay_items for each row execute function public.keep_group_items();

-- The amounts of a group from a day on. Without an ID it is a new group.
create function public.save_cost_group(p_id uuid, p_name text, p_from date, p_items jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  g public.cost_groups;
  a public.cost_group_amounts;
  v_old jsonb;
  v_new jsonb;
  v_changes jsonb;
begin
  perform public.check_pay_rules_admin();
  if exists (select 1 from jsonb_object_keys(p_items) k where k not in (select id::text from public.pay_items where kind = 'cost')) then
    raise exception 'A company cost was deleted. Refresh the page.';
  end if;
  if p_id is null then
    insert into public.cost_groups (name) values (btrim(p_name)) returning * into g;
  else
    select * into g from public.cost_groups where id = p_id for update;
    if not found then raise exception 'This cost group was deleted. Refresh the page.'; end if;
    select * into a from public.cost_group_amounts where group_id = p_id and from_date <= p_from order by from_date desc limit 1;
    update public.cost_groups set name = btrim(p_name) where id = p_id;
  end if;
  v_old := case when p_id is null then '{}' else jsonb_build_object('name', g.name) end
    || coalesce((select jsonb_object_agg(i.name, x.value) from jsonb_each(a.items) x join public.pay_items i on i.id::text = x.key), '{}');
  v_new := jsonb_build_object('name', btrim(p_name)) || coalesce((select jsonb_object_agg(i.name, x.value) from jsonb_each(p_items) x join public.pay_items i on i.id::text = x.key), '{}');
  v_changes := public.log_diff(v_old, v_new, array(select jsonb_object_keys(v_old || v_new) order by 1));
  if v_changes = '[]' and a.id is not null then return; end if;
  if a.id is null or a.items is distinct from p_items then
    insert into public.cost_group_amounts (group_id, from_date, items, saved_by_name) values (g.id, p_from, p_items, me)
    on conflict (group_id, from_date) do update set items = excluded.items, saved_by_name = excluded.saved_by_name, saved_at = now();
  end if;
  perform public.write_admin_log(auth.uid(), me, false, 'pay_rules.saved',
    jsonb_build_array(jsonb_build_object('about', 'Cost group ' || btrim(p_name), 'days', jsonb_build_array(p_from), 'changes', v_changes)), null);
end $$;

create function public.delete_cost_group(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.check_pay_rules_admin();
  if exists (select 1 from public.worker_pay where group_id = p_id) then
    raise exception 'Workers are or were in this cost group, so it cannot be deleted.';
  end if;
  delete from public.cost_groups where id = p_id returning name into v_name;
  if v_name is null then return; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay_rules.deleted', jsonb_build_array(jsonb_build_object('about', 'Cost group ' || v_name)), null);
end $$;

-- As before, with the cost group.
create or replace function public.pay_words(p jsonb) returns jsonb
language sql stable security definer set search_path = '' as $$
  select case when p is null then '{}' else
    jsonb_build_object('pay_rules', (select name from public.pay_rule_sets where id = (p ->> 'set_id')::uuid),
      'rate', (p ->> 'rate')::numeric(10, 2), 'min_hours', (p ->> 'min_hours')::numeric(5, 1), 'rest_day', p -> 'rest_day', 'cpf', coalesce((p ->> 'cpf')::boolean, false),
      'cost_group', (select name from public.cost_groups where id = (p ->> 'group_id')::uuid))
    || coalesce((select jsonb_object_agg(key || ' rate', value) from jsonb_each(p -> 'own')), '{}')
    || coalesce((select jsonb_object_agg(i.name, x.value) from jsonb_each(p -> 'items') x join public.pay_items i on i.id::text = x.key), '{}') end;
$$;

-- Workers' pay is saved with its group. One that says nothing about a group keeps the one it had. The rest stays as it is.
do $$
declare
  v_def text := pg_get_functiondef('public.save_worker_pay(jsonb, text)'::regprocedure);
  v_from text[] := array['v_old := public.pay_words(v_old);', 'min_hours, rest_day, cpf, saved_by_name)', 'coalesce((p ->> ''cpf'')::boolean, false), me)', 'cpf = excluded.cpf,'];
  v_to text[] := array['if not p ? ''group_id'' then p := p || jsonb_build_object(''group_id'', v_old -> ''group_id''); end if;
      v_old := public.pay_words(v_old);', 'min_hours, rest_day, cpf, group_id, saved_by_name)', 'coalesce((p ->> ''cpf'')::boolean, false), (p ->> ''group_id'')::uuid, me)', 'cpf = excluded.cpf, group_id = excluded.group_id,'];
begin
  for i in 1 .. 4 loop
    if position(v_from[i] in v_def) = 0 then raise exception 'save_worker_pay has changed, so this script does not fit any more.'; end if;
    v_def := replace(v_def, v_from[i], v_to[i]);
  end loop;
  execute v_def;
end $$;

-- -------------------------------------------------------------- the last day of work

alter table public.workers add column last_day date;
grant select (last_day) on public.workers to authenticated;

create function public.set_last_day(p_worker uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  w public.workers := public.check_pay_worker(p_worker);
begin
  if p_day is not distinct from w.last_day then return; end if;
  if p_day < (select joined_on from public.worker_leave where worker_id = p_worker) then
    raise exception 'The last day cannot be before the day that % started work.', w.full_name;
  end if;
  update public.workers set last_day = p_day where id = p_worker;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay.last_day', jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'changes', jsonb_build_array(jsonb_build_object('field', 'last_day', 'from', w.last_day, 'to', p_day)))), null);
end $$;

-- ------------------------------------------------------------- course and downtime

-- Days without work that are paid as a normal day, and that no client pays for.
create table public.day_marks (
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null check (day >= '2026-12-01'),
  kind text not null check (kind in ('Course', 'Downtime')),
  note text check (length(note) <= 300),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  primary key (worker_id, day)
);
create trigger a_own_companies_only before insert or update or delete on public.day_marks
  for each row execute function public.own_companies_only('worker_id');

-- Marks days, or takes the marks away when p_kind is empty. Of several days, Sundays and public holidays are left out, and
-- so is a day that a worker worked. Gives back how many days it changed.
create function public.mark_days(p_workers uuid[], p_from date, p_to date, p_kind text default null, p_note text default null) returns int
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  w public.workers;
  v_id uuid;
  v_days date[];
  v_done date[];
  v_log jsonb := '[]';
  v_count int := 0;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  if p_from < public.timecard_start() or p_to < p_from or p_to > p_from + 61 or p_to > public.sg_today() + 62 then
    raise exception 'Choose days from % on, at most 2 months at once.', to_char(public.timecard_start(), 'FMDD Mon YYYY');
  end if;
  select array_agg(d::date) into v_days from generate_series(p_from, p_to, interval '1 day') d
  where p_kind is null or p_from = p_to or (extract(dow from d) <> 0 and not exists (select 1 from public.public_holidays h where h.day = d::date));
  foreach v_id in array (select coalesce(array_agg(x order by x), '{}') from (select distinct unnest(p_workers) x) s) loop
    select * into w from public.workers where id = v_id;
    if not found then raise exception 'A worker was deleted. Refresh the page.'; end if;
    perform public.open_timecard(v_id, m::date) from generate_series(date_trunc('month', p_from), p_to, interval '1 month') m;
    if p_kind is null then
      with gone as (delete from public.day_marks where worker_id = v_id and day = any (v_days) returning day)
      select array_agg(day order by day) into v_done from gone;
    else
      with saved as (
        insert into public.day_marks (worker_id, day, kind, note, saved_by_name)
        select v_id, d, p_kind, nullif(btrim(p_note), ''), me from unnest(v_days) d
        where not exists (select 1 from public.attendance_logs l where l.worker_id = v_id and l.attendance_date = d)
        on conflict (worker_id, day) do update set kind = excluded.kind, note = excluded.note, saved_by_name = excluded.saved_by_name, saved_at = now()
          where (day_marks.kind, day_marks.note) is distinct from (excluded.kind, excluded.note)
        returning day
      ) select array_agg(day order by day) into v_done from saved;
    end if;
    continue when v_done is null;
    v_count := v_count + cardinality(v_done);
    v_log := v_log || jsonb_strip_nulls(jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'about', p_kind, 'days', to_jsonb(v_done), 'reason', nullif(btrim(p_note), '')));
  end loop;
  if v_count > 0 then
    perform public.write_admin_log(auth.uid(), me, false, case when p_kind is null then 'timecard.unmarked' else 'timecard.marked' end, v_log, null);
  end if;
  return v_count;
end $$;

-- ----------------------------------------------------------------- one month only

-- What is added to or taken off the pay of one month. The amount is never below 0: the kind says which way it goes.
create table public.pay_adjustments (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  month date not null check (month >= '2026-12-01' and extract(day from month) = 1),
  kind text not null check (kind in ('Addition', 'Advance', 'Penalty', 'Deduction', 'CPF', 'Company CPF')),
  amount numeric(10, 2) not null check (amount > 0),
  reason text check (length(reason) <= 300),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  check (kind in ('CPF', 'Company CPF') or coalesce(btrim(reason), '') <> '')
);
create index pay_adjustments_worker_idx on public.pay_adjustments (worker_id, month);
create index pay_adjustments_month_idx on public.pay_adjustments (month);
create unique index pay_adjustments_cpf_idx on public.pay_adjustments (worker_id, month, kind) where kind in ('CPF', 'Company CPF');

-- A loan is taken off in parts, every month from the first one until it is paid back or ended.
create table public.pay_loans (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  amount numeric(10, 2) not null check (amount > 0),
  monthly numeric(10, 2) not null check (monthly > 0),
  from_month date not null check (from_month >= '2026-12-01' and extract(day from from_month) = 1),
  -- From this month on nothing more is taken off.
  ended_month date check (ended_month >= from_month and extract(day from ended_month) = 1),
  reason text not null check (btrim(reason) <> '' and length(reason) <= 300),
  saved_by_name text,
  saved_at timestamptz not null default now(),
  check (monthly <= amount)
);
create index pay_loans_worker_idx on public.pay_loans (worker_id);

create function public.save_pay_adjustment(p_id uuid, p_worker uuid, p_month date, p_kind text, p_amount numeric, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  w public.workers := public.check_pay_worker(p_worker);
  me text := public.log_name(auth.uid());
  a public.pay_adjustments;
  v_new jsonb := jsonb_build_object('kind', p_kind, 'amount', round(p_amount, 2), 'note', nullif(btrim(p_reason), ''));
  v_changes jsonb;
begin
  if p_id is not null then
    select * into a from public.pay_adjustments where id = p_id and worker_id = p_worker and month = p_month for update;
    if not found then raise exception 'This amount was deleted. Refresh the page.'; end if;
  end if;
  v_changes := public.log_diff(case when p_id is null then '{}' else to_jsonb(a) || jsonb_build_object('note', a.reason) end, v_new, array['kind', 'amount', 'note']);
  if v_changes = '[]' then return; end if;
  if p_id is null then
    insert into public.pay_adjustments (worker_id, month, kind, amount, reason, saved_by_name) values (p_worker, p_month, p_kind, p_amount, v_new ->> 'note', me);
  else
    update public.pay_adjustments set kind = p_kind, amount = p_amount, reason = v_new ->> 'note', saved_by_name = me, saved_at = now() where id = p_id;
  end if;
  perform public.write_admin_log(auth.uid(), me, false, 'pay.month', jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'month', p_month, 'changes', v_changes)), null);
end $$;

create function public.delete_pay_adjustment(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  a public.pay_adjustments;
  w public.workers;
begin
  select * into a from public.pay_adjustments where id = p_id for update;
  w := public.check_pay_worker(a.worker_id);
  delete from public.pay_adjustments where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay.month', jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'month', a.month, 'changes', public.log_diff(to_jsonb(a), '{}', array['kind', 'amount', 'reason']))), null);
end $$;

create function public.save_pay_loan(p_worker uuid, p_amount numeric, p_monthly numeric, p_from date, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  w public.workers := public.check_pay_worker(p_worker);
  me text := public.log_name(auth.uid());
begin
  insert into public.pay_loans (worker_id, amount, monthly, from_month, reason, saved_by_name) values (p_worker, p_amount, p_monthly, p_from, btrim(p_reason), me);
  perform public.write_admin_log(auth.uid(), me, false, 'pay.loan_added', jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'month', p_from, 'reason', btrim(p_reason),
    'changes', public.log_diff('{}', jsonb_build_object('amount', round(p_amount, 2), 'monthly', round(p_monthly, 2)), array['amount', 'monthly']))), null);
end $$;

-- Nothing more is taken off from p_month on. Without a month the loan goes on again.
create function public.end_pay_loan(p_id uuid, p_month date) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.pay_loans;
  w public.workers;
begin
  select * into l from public.pay_loans where id = p_id for update;
  w := public.check_pay_worker(l.worker_id);
  if l.ended_month is not distinct from p_month then return; end if;
  if p_month < l.from_month then raise exception 'The loan starts later. Delete it instead.'; end if;
  update public.pay_loans set ended_month = p_month where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay.loan_ended', jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'about', 'Loan of $' || l.amount,
    'changes', jsonb_build_array(jsonb_build_object('field', 'loan_ended', 'from', l.ended_month, 'to', p_month)))), null);
end $$;

create function public.delete_pay_loan(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.pay_loans;
  w public.workers;
begin
  select * into l from public.pay_loans where id = p_id for update;
  w := public.check_pay_worker(l.worker_id);
  delete from public.pay_loans where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'pay.loan_deleted', jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'month', l.from_month, 'changes', public.log_diff(to_jsonb(l), '{}', array['amount', 'monthly', 'reason']))), null);
end $$;

-- ----------------------------------------------------------------------- Saturdays

-- 4 normal hours on a Saturday, then overtime: 5 days of 8 hours and 4 on Saturday are the 44 hours of the week.
update public.pay_rule_versions set settings = settings || '{"saturday_hours": 4}'
where not settings ? 'saturday_hours' and (settings ->> 'day_hours')::numeric > 4 and (settings ->> 'days_per_week')::numeric > 5 and settings ->> 'rest_day' <> 'Saturday';

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['cost_groups', 'cost_group_amounts', 'day_marks', 'pay_adjustments', 'pay_loans'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
    execute format('create policy "admins read" on public.%I for select to authenticated using ((select public.%I()))', t, case when t = 'day_marks' then 'is_admin' else 'can_see_pay' end);
  end loop;
  foreach t in array array['day_marks', 'pay_adjustments', 'pay_loans'] loop
    execute format('create policy "own companies only" on public.%I as restrictive for select to authenticated
      using ((select public.sees_all_companies()) or worker_id in (select id from public.workers))', t);
  end loop;
end $$;

revoke all on function public.keep_group_items(), public.save_cost_group(uuid, text, date, jsonb), public.delete_cost_group(uuid), public.set_last_day(uuid, date),
  public.mark_days(uuid[], date, date, text, text), public.save_pay_adjustment(uuid, uuid, date, text, numeric, text), public.delete_pay_adjustment(uuid),
  public.save_pay_loan(uuid, numeric, numeric, date, text), public.end_pay_loan(uuid, date), public.delete_pay_loan(uuid)
  from public, anon, authenticated, service_role;
grant execute on function public.save_cost_group(uuid, text, date, jsonb), public.delete_cost_group(uuid), public.set_last_day(uuid, date),
  public.mark_days(uuid[], date, date, text, text), public.save_pay_adjustment(uuid, uuid, date, text, numeric, text), public.delete_pay_adjustment(uuid),
  public.save_pay_loan(uuid, numeric, numeric, date, text), public.end_pay_loan(uuid, date), public.delete_pay_loan(uuid)
  to authenticated;
