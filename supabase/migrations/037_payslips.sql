-- Payslips: what a worker sees of an approved pay. A Super Admin shows them, so a month can first be compared with the
-- payroll of now. It only adds to what is there, and shows nothing to anyone by itself.
-- Safe to run while the earlier version of the app is still live.

-- The name of the employer as it must be on a payslip. Empty: the name of the company in the app.
alter table public.companies add column legal_name text check (legal_name = btrim(legal_name) and legal_name <> '' and length(legal_name) <= 200);

create table public.payslips (
  id uuid primary key default gen_random_uuid(),
  -- The approved pay. Opening that month again takes its payslips away.
  state_id uuid not null references public.month_states (id) on delete cascade,
  month date not null,
  -- Empty once the worker is deleted.
  worker_id uuid references public.workers (id) on delete set null,
  -- As it was when it was shown. Without what the worker costs the company.
  slip jsonb not null check (jsonb_typeof(slip) = 'object'),
  shown_by_name text not null,
  shown_at timestamptz not null default now(),
  unique (state_id, worker_id)
);
create index payslips_worker_idx on public.payslips (worker_id, month desc);

-- ----------------------------------------------------------------------- changes

-- Shows the payslips that are ready and not shown yet. Only the server calls this, since it works them out.
create function public.show_payslips(p_admin uuid, p_state uuid, p_slips jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  me text := public.log_name(p_admin);
  s public.month_states;
  n int;
begin
  if not exists (select 1 from public.profiles where id = p_admin and role = 'super_admin' and not must_change_password) then
    raise exception 'Only a Super Admin can show payslips to workers.' using errcode = '42501';
  end if;
  -- Nobody opens the month again meanwhile.
  select * into s from public.month_states where id = p_state and kind = 'pay' for update;
  if s.id is null then raise exception 'The pay is not approved any more. Refresh the page.'; end if;
  insert into public.payslips (state_id, month, worker_id, slip, shown_by_name)
  select s.id, s.month, w.id, x.value, me
  from jsonb_array_elements(p_slips) x join public.workers w on w.id = (x.value ->> 'id')::uuid
  -- Only for who is in the approved pay, with the amount that was approved.
  where exists (select 1 from public.month_pay p where p.state_id = s.id and p.worker_id = w.id and (p.figures ->> 'net')::numeric = (x.value ->> 'net')::numeric)
  on conflict do nothing;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'There is no new payslip to show. Refresh the page.'; end if;
  perform public.write_admin_log(p_admin, me, false, 'payslips.shown', jsonb_build_array(jsonb_build_object('about', n || case when n = 1 then ' payslip' else ' payslips' end, 'month', s.month)), null);
  return n;
end $$;

create function public.hide_payslips(p_state uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_month date;
  n int;
begin
  if not public.is_super_admin() then raise exception 'Only a Super Admin can hide payslips.' using errcode = '42501'; end if;
  if coalesce(btrim(p_reason), '') = '' or length(p_reason) > 300 then raise exception 'Write a reason of at most 300 letters.'; end if;
  select month into v_month from public.month_states where id = p_state for update;
  delete from public.payslips where state_id = p_state;
  get diagnostics n = row_count;
  if n = 0 then raise exception 'These payslips are not shown any more. Refresh the page.'; end if;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'payslips.hidden', jsonb_build_array(jsonb_build_object(
    'about', n || case when n = 1 then ' payslip' else ' payslips' end, 'month', v_month, 'reason', btrim(p_reason))), null);
end $$;

create function public.set_legal_name(p_company uuid, p_name text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.companies;
  v_new text := nullif(btrim(p_name), '');
begin
  if not public.is_super_admin() then raise exception 'Only a Super Admin can change companies.' using errcode = '42501'; end if;
  select * into c from public.companies where id = p_company for update;
  if c.id is null or c.legal_name is not distinct from v_new then return; end if;
  update public.companies set legal_name = v_new where id = p_company;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'company.edited', jsonb_build_array(jsonb_build_object(
    'about', c.name, 'changes', public.log_diff(to_jsonb(c), to_jsonb(c) || jsonb_build_object('legal_name', v_new), array['legal_name']))), null);
end $$;

-- ------------------------------------------------------------------------ access

-- Workers read their own through the server, which checks who they are.
alter table public.payslips enable row level security;
revoke all on public.payslips from anon, authenticated;
grant all on public.payslips to service_role;
grant select on public.payslips to authenticated;
create policy "admins read" on public.payslips for select to authenticated using ((select public.can_see_pay()));
create policy "own companies only" on public.payslips as restrictive for select to authenticated
  using ((select public.sees_all_companies()) or worker_id in (select id from public.workers));

revoke all on function public.show_payslips(uuid, uuid, jsonb), public.hide_payslips(uuid, text), public.set_legal_name(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.show_payslips(uuid, uuid, jsonb) to service_role;
grant execute on function public.hide_payslips(uuid, text), public.set_legal_name(uuid, text) to authenticated;
