-- Months of claims, of own workers' pay and of subcontractors get a status, and keep their figures from then on.
-- It only adds to what is there. Nothing is submitted or approved by this script.

-- A month without a row here is a draft: its figures still follow the timecards, prices and pay.
create table public.month_states (
  id uuid primary key default gen_random_uuid(),
  kind text not null check (kind in ('claim', 'pay', 'sub')),
  month date not null check (month >= '2026-12-01' and extract(day from month) = 1),
  -- What it is about. The pay is that of all own workers together.
  sheet_id uuid references public.claim_sheets (id) on delete restrict,
  company_id uuid references public.companies (id) on delete restrict,
  status text not null,
  -- Before GST. Empty for the pay: Payroll admins of some companies see its status, but not what everyone gets.
  amount numeric(14, 2) check (amount > 0),
  -- What the client agreed to pay.
  certified numeric(14, 2) check (certified >= 0),
  paid_on date,
  -- Each step with its status, by, at, note, and the amount or the day it was paid.
  steps jsonb not null default '[]' check (jsonb_typeof(steps) = 'array'),
  unique nulls not distinct (kind, month, sheet_id, company_id),
  check ((kind = 'claim') = (sheet_id is not null) and (kind = 'sub') = (company_id is not null)),
  check ((kind = 'pay') = (amount is null)),
  check (status in ('Submitted', 'Certified', 'Paid') and kind = 'claim' or status in ('Approved', 'Paid') and kind <> 'claim'),
  check ((certified is not null) = (kind = 'claim' and status <> 'Submitted')),
  check ((paid_on is not null) = (status = 'Paid'))
);
create index month_states_sheet_idx on public.month_states (sheet_id);
create index month_states_company_idx on public.month_states (company_id);

-- The figures of that moment: the claim or the month of the subcontractor, and its part of the money report.
create table public.month_figures (
  state_id uuid primary key references public.month_states (id) on delete cascade,
  sheet jsonb,
  rows jsonb not null check (jsonb_typeof(rows) = 'array')
);
-- The pay, worker by worker, so that each Payroll admin sees their own workers.
create table public.month_pay (
  state_id uuid not null references public.month_states (id) on delete cascade,
  place int not null,
  -- Empty once the worker is deleted.
  worker_id uuid references public.workers (id) on delete set null,
  figures jsonb not null,
  primary key (state_id, place)
);
create index month_pay_worker_idx on public.month_pay (worker_id);

-- "Claim ABC-02"
create function public.month_words(s public.month_states) returns text
language sql stable security definer set search_path = '' as $$
  select case s.kind when 'claim' then 'Claim ' || (select name from public.claim_sheets where id = s.sheet_id)
    when 'sub' then 'Subcontractor ' || (select name from public.companies where id = s.company_id) else 'Own workers'' pay' end;
$$;

-- ----------------------------------------------------------------------- changes

-- Submits a claim, or approves the pay or a subcontractor, and keeps its figures. Only the server calls this, since it
-- works out the figures; it says which admin asked for it.
create function public.keep_month(p_admin uuid, p_kind text, p_month date, p_ref uuid, p_amount numeric, p_note text, p_sheet jsonb, p_rows jsonb, p_pay jsonb) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(p_admin);
  p public.profiles;
  s public.month_states;
begin
  select * into p from public.profiles where id = p_admin;
  if p.id is null or p.must_change_password or not (p.role = 'super_admin' or (p_kind = 'claim' and p.role in ('admin', 'site_admin') and p.payroll and p.all_companies)) then
    raise exception '%', case when p_kind = 'claim' then 'Only a Super Admin, or a Payroll admin of all companies, can submit a claim.' else 'Only a Super Admin can approve this.' end using errcode = '42501';
  end if;
  if public.sg_today() < p_month + interval '1 month' then raise exception 'This month is not over yet.'; end if;
  s.kind := p_kind;
  s.month := p_month;
  s.sheet_id := case when p_kind = 'claim' then p_ref end;
  s.company_id := case when p_kind = 'sub' then p_ref end;
  s.status := case when p_kind = 'claim' then 'Submitted' else 'Approved' end;
  s.amount := case when p_kind <> 'pay' then round(p_amount, 2) end;
  insert into public.month_states (kind, month, sheet_id, company_id, status, amount, steps)
  values (s.kind, s.month, s.sheet_id, s.company_id, s.status, s.amount, jsonb_build_array(jsonb_strip_nulls(jsonb_build_object('status', s.status, 'by', me, 'at', now(), 'amount', s.amount, 'note', nullif(btrim(p_note), '')))))
  on conflict do nothing returning * into s;
  if s.id is null then raise exception 'Someone did this already. Refresh the page.'; end if;
  insert into public.month_figures (state_id, sheet, rows) values (s.id, p_sheet, p_rows);
  if p_kind = 'pay' then
    insert into public.month_pay (state_id, place, worker_id, figures)
    select s.id, x.place, (select id from public.workers where id = (x.value ->> 'id')::uuid), x.value from jsonb_array_elements(p_pay) with ordinality x (value, place);
  end if;
  perform public.write_admin_log(p_admin, me, false, 'month.' || lower(s.status), jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'about', public.month_words(s), 'month', s.month, 'reason', nullif(btrim(p_note), ''), 'changes', public.log_diff('{}', jsonb_build_object('amount', round(p_amount, 2)), array['amount'])))), null);
end $$;

-- What the client certified, or the day that it was paid. Certifying again corrects the amount.
create function public.move_month(p_id uuid, p_status text, p_amount numeric, p_paid_on date, p_note text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  v_old public.month_states;
  s public.month_states;
  v_note text := nullif(btrim(p_note), '');
begin
  if not coalesce(public.sees_money(), false) then
    raise exception 'Only a Super Admin, or a Payroll admin of all companies, can change this.' using errcode = '42501';
  end if;
  select * into v_old from public.month_states where id = p_id for update;
  if v_old.id is null or not (
    (p_status = 'Certified' and v_old.kind = 'claim' and v_old.status in ('Submitted', 'Certified'))
    or (p_status = 'Paid' and v_old.status = case when v_old.kind = 'claim' then 'Certified' else 'Approved' end)
  ) then
    raise exception 'The status has changed. Refresh the page.';
  end if;
  if p_status = 'Certified' and p_amount is null then raise exception 'Enter the amount that the client certified.'; end if;
  if p_status = 'Paid' and (p_paid_on is null or p_paid_on > public.sg_today() or p_paid_on < v_old.month) then
    raise exception 'Choose the day that it was paid, not in the future and not before the month.';
  end if;
  update public.month_states set status = p_status, certified = case when p_status = 'Certified' then round(p_amount, 2) else certified end, paid_on = case when p_status = 'Paid' then p_paid_on end,
    steps = steps || jsonb_strip_nulls(jsonb_build_object('status', p_status, 'by', me, 'at', now(), 'amount', case when p_status = 'Certified' then round(p_amount, 2) end, 'paid_on', case when p_status = 'Paid' then p_paid_on end, 'note', v_note))
  where id = p_id returning * into s;
  perform public.write_admin_log(auth.uid(), me, false, 'month.' || lower(p_status), jsonb_build_array(jsonb_strip_nulls(jsonb_build_object(
    'about', public.month_words(s), 'month', s.month, 'reason', v_note, 'changes', public.log_diff(to_jsonb(v_old), to_jsonb(s), array['certified', 'paid_on'])))), null);
end $$;

-- One step back. Before the first step the month is a draft again, and its figures go.
create function public.undo_month(p_id uuid, p_status text, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(auth.uid());
  s public.month_states;
  v_to text;
begin
  if not public.is_super_admin() then raise exception 'Only a Super Admin can open this again.' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' or length(p_reason) > 300 then raise exception 'Write a reason of at most 300 letters.'; end if;
  select * into s from public.month_states where id = p_id and status = p_status for update;
  if s.id is null then raise exception 'The status has changed. Refresh the page.'; end if;
  v_to := case when s.status = 'Paid' and s.kind = 'claim' then 'Certified' when s.status = 'Paid' then 'Approved' when s.status = 'Certified' then 'Submitted' else 'Draft' end;
  perform public.write_admin_log(auth.uid(), me, false, 'month.undone', jsonb_build_array(jsonb_build_object(
    'about', public.month_words(s), 'month', s.month, 'reason', btrim(p_reason),
    'changes', jsonb_build_array(jsonb_build_object('field', 'status', 'from', s.status, 'to', v_to))
      || public.log_diff(to_jsonb(s), case when v_to = 'Draft' then '{}' when v_to = 'Submitted' then to_jsonb(s) - 'certified' else to_jsonb(s) - 'paid_on' end, array['amount', 'certified', 'paid_on']))), null);
  if v_to = 'Draft' then
    delete from public.month_states where id = p_id;
  else
    update public.month_states set status = v_to, paid_on = null, certified = case when v_to = 'Certified' then certified end,
      steps = (select jsonb_agg(x.value order by x.place) from jsonb_array_elements(steps) with ordinality x (value, place) where x.value ->> 'status' <> p_status)
    where id = p_id;
  end if;
end $$;

-- ------------------------------------------------------- an approved pay stays as it is

-- What is entered for a month, and the loans that it took a part of.
create function public.keep_approved_pay() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_from date;
  v_to date := 'infinity';
  v_month date;
begin
  -- A worker who is deleted takes their amounts along. The approved figures stay.
  if tg_op = 'DELETE' and not exists (select 1 from public.workers where id = old.worker_id) then return old; end if;
  if tg_table_name = 'pay_adjustments' then
    v_from := case when tg_op = 'DELETE' then old.month else new.month end;
    v_to := v_from;
  elsif tg_op = 'UPDATE' then
    if old.ended_month is not distinct from new.ended_month then return new; end if;
    v_from := least(old.ended_month, new.ended_month);
  else
    v_from := case when tg_op = 'DELETE' then old.from_month else new.from_month end;
  end if;
  select min(month) into v_month from public.month_states where kind = 'pay' and month between v_from and v_to;
  if v_month is not null then
    raise exception 'The pay of % is approved, so this cannot change any more. A Super Admin can open it again.', to_char(v_month, 'FMMonth YYYY');
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger keep_approved_pay before insert or update or delete on public.pay_adjustments for each row execute function public.keep_approved_pay();
create trigger keep_approved_pay before insert or update or delete on public.pay_loans for each row execute function public.keep_approved_pay();

create function public.keep_submitted_sheet() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if exists (select 1 from public.month_states where sheet_id = old.id) then
    raise exception 'A month of % is submitted, so this claim sheet stays.', old.name;
  end if;
  return old;
end $$;
create trigger keep_submitted_sheet before delete on public.claim_sheets for each row execute function public.keep_submitted_sheet();

-- ------------------------------------------------------------------------ access

do $$
declare
  t text;
begin
  foreach t in array array['month_states', 'month_figures', 'month_pay'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
    execute format('grant select on public.%I to authenticated', t);
  end loop;
end $$;
create policy "admins read" on public.month_states for select to authenticated using (case when kind = 'pay' then (select public.can_see_pay()) else (select public.sees_money()) end);
create policy "admins read" on public.month_figures for select to authenticated using ((select public.sees_money()));
create policy "admins read" on public.month_pay for select to authenticated using ((select public.can_see_pay()));
create policy "own companies only" on public.month_pay as restrictive for select to authenticated
  using ((select public.sees_all_companies()) or worker_id in (select id from public.workers));

revoke all on function public.month_words(public.month_states), public.keep_month(uuid, text, date, uuid, numeric, text, jsonb, jsonb, jsonb), public.move_month(uuid, text, numeric, date, text),
  public.undo_month(uuid, text, text), public.keep_approved_pay(), public.keep_submitted_sheet()
  from public, anon, authenticated, service_role;
grant execute on function public.keep_month(uuid, text, date, uuid, numeric, text, jsonb, jsonb, jsonb) to service_role;
grant execute on function public.move_month(uuid, text, numeric, date, text), public.undo_month(uuid, text, text) to authenticated;
