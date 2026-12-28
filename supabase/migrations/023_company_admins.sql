-- Admins who look after chosen companies only.
-- Existing admins keep all companies, so the earlier version of the app keeps working after this.
-- An admin sees a worker whose Work Permit company or payout company is theirs. Every rule here comes
-- on top of the earlier ones: nobody can do more than before.

-- ------------------------------------------------------------ who looks after what

alter table public.profiles
  -- Also companies that are added later. Always so for a Super Admin.
  add column all_companies boolean not null default true;
-- An account that is added without a choice sees nobody, not everybody.
alter table public.profiles alter column all_companies set default false;

create table public.admin_companies (
  admin_id uuid not null references public.profiles (id) on delete cascade,
  company_id uuid not null references public.companies (id) on delete cascade,
  primary key (admin_id, company_id)
);
create index admin_companies_company_idx on public.admin_companies (company_id);
alter table public.admin_companies enable row level security;
revoke all on public.admin_companies from anon, authenticated;
grant all on public.admin_companies to service_role;

create function public.sees_all_companies() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'site_admin', 'super_admin') and not must_change_password
      and (role = 'super_admin' or all_companies)
  );
$$;

-- The companies chosen for the signed-in admin. For someone who sees all companies this says nothing.
create function public.my_company_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(company_id), '{}') from public.admin_companies where admin_id = (select auth.uid());
$$;
create function public.my_companies() returns text[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(c.name order by c.name), '{}')
  from public.admin_companies a join public.companies c on c.id = a.company_id
  where a.admin_id = (select auth.uid());
$$;
revoke all on function public.sees_all_companies(), public.my_company_ids(), public.my_companies() from public, anon, authenticated;
grant execute on function public.sees_all_companies(), public.my_company_ids(), public.my_companies() to authenticated, service_role;

create function public.set_admin_companies(p_admin uuid, p_all boolean, p_companies uuid[]) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not p_all and cardinality(p_companies) = 0 then
    raise exception 'Choose at least one company, or All companies.';
  end if;
  update public.profiles set all_companies = p_all where id = p_admin;
  delete from public.admin_companies where admin_id = p_admin;
  if not p_all then
    insert into public.admin_companies (admin_id, company_id) select distinct p_admin, c from unnest(p_companies) c;
  end if;
end $$;
revoke all on function public.set_admin_companies(uuid, boolean, uuid[]) from public, anon, authenticated;
grant execute on function public.set_admin_companies(uuid, boolean, uuid[]) to service_role;

-- ------------------------------------------------------------------ what they see

-- "Restrictive" rules are needed as well as the earlier "admins ..." rules.
create policy "own companies only" on public.workers as restrictive for all to authenticated
  using (
    (select public.sees_all_companies())
    or named_employer = any ((select public.my_companies())::text[]) or payout_company = any ((select public.my_companies())::text[])
  )
  with check (
    (select public.sees_all_companies())
    or named_employer = any ((select public.my_companies())::text[]) or payout_company = any ((select public.my_companies())::text[])
  );

-- What belongs to a worker is seen by those who see the worker.
do $$
declare
  t text;
  seen text;
begin
  foreach t in array array[
    'attendance_logs', 'attendance_corrections', 'worker_devices', 'notice_reads', 'detail_reports', 'leave_requests', 'certificates',
    'face_changes', 'ppe_issues', 'signatures', 'timecard_adjustments', 'timecard_approvals', 'timecard_early_closings',
    'timecard_month_signs', 'timecard_reviews', 'timecard_signs', 'clock_devices', 'clock_reminders', 'late_decisions', 'leave_photo_views'
  ] loop
    seen := '(select public.sees_all_companies()) or ' || case
      when t in ('clock_devices', 'clock_reminders', 'late_decisions') then 'log_id in (select id from public.attendance_logs)'
      when t = 'leave_photo_views' then 'leave_id in (select id from public.leave_requests)'
      else 'worker_id in (select id from public.workers)' end;
    execute format('create policy "own companies only" on public.%I as restrictive for all to authenticated using (%s) with check (%s)', t, seen, seen);
  end loop;
end $$;

create policy "own companies only" on public.device_alerts as restrictive for all to authenticated
  using (
    (select public.sees_all_companies())
    or worker_id in (select id from public.workers) or other_worker_id in (select id from public.workers)
  );

-- These photos are in a folder with the ID of the worker.
create policy "own companies only" on storage.objects as restrictive for select to authenticated
  using (
    bucket_id not in ('face-captures', 'ppe-photos', 'certificates')
    or (select public.sees_all_companies())
    or split_part(name, '/', 1) in (select id::text from public.workers)
  );

-- ---------------------------------------------------------------- what they change

-- Many admin functions run with the rights of the database owner, so the rules above do not stop them. This does.
create function public.own_companies_only() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_worker uuid;
begin
  if auth.uid() is not null and not public.sees_all_companies() then
    r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
    v_worker := case tg_argv[0]
      when 'log_id' then (select worker_id from public.attendance_logs where id = (r ->> 'log_id')::uuid)
      when 'leave_id' then (select worker_id from public.leave_requests where id = (r ->> 'leave_id')::uuid)
      else (r ->> 'worker_id')::uuid end;
    if not exists (
      select 1 from public.workers w where w.id = v_worker and array[w.named_employer, w.payout_company] && public.my_companies()
    ) then
      raise exception 'This worker belongs to another company.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
do $$
declare
  t text;
begin
  foreach t in array array[
    'attendance_logs', 'attendance_corrections', 'detail_reports', 'leave_requests', 'certificates', 'face_changes', 'ppe_issues',
    'timecard_adjustments', 'timecard_approvals', 'timecard_early_closings', 'timecard_month_signs', 'timecard_reviews', 'timecard_signs',
    'late_decisions', 'leave_photo_views'
  ] loop
    execute format('create trigger a_own_companies_only before insert or update or delete on public.%I
      for each row execute function public.own_companies_only(%L)', t,
      case t when 'late_decisions' then 'log_id' when 'leave_photo_views' then 'leave_id' else 'worker_id' end);
  end loop;
end $$;

-- Runs after default_payout_company, which comes first in the alphabet.
create function public.keep_own_company() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  mine text[];
begin
  if auth.uid() is null or public.sees_all_companies() then
    return new;
  end if;
  mine := public.my_companies();
  if tg_op = 'INSERT' then
    if not coalesce(new.named_employer = any (mine), false) and not coalesce(new.payout_company = any (mine), false) then
      raise exception 'Choose one of your companies as the Work Permit company or the payout company.';
    end if;
    return new;
  end if;
  if not array[old.named_employer, old.payout_company] && mine then
    raise exception 'This worker belongs to another company.';
  end if;
  if new.named_employer is distinct from old.named_employer and old.named_employer <> all (mine) then
    raise exception 'Only a Super Admin can change the Work Permit company from %.', old.named_employer;
  end if;
  if new.payout_company is distinct from old.payout_company and old.payout_company <> all (mine) then
    raise exception 'Only a Super Admin can change the payout company from %.', old.payout_company;
  end if;
  if not array[new.named_employer, new.payout_company] && mine then
    raise exception 'Keep at least one of your companies. Only a Super Admin can move a worker to another company.';
  end if;
  return new;
end $$;
create trigger keep_own_company before insert or update on public.workers
  for each row execute function public.keep_own_company();

-- Everyone uses the same lists.
create function public.keep_shared_lists() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if public.is_admin() and not public.sees_all_companies() then
    raise exception 'Only an admin who looks after all companies can change this.';
  end if;
  return null;
end $$;
do $$
declare
  t text;
begin
  foreach t in array array['sites', 'packages', 'sub_packages', 'package_times', 'trades', 'permits', 'ppe_items', 'ppe_sub_items', 'public_holidays', 'meal_breaks'] loop
    execute format('create trigger a_keep_shared_lists before insert or update or delete on public.%I
      for each statement execute function public.keep_shared_lists()', t);
  end loop;
end $$;

-- ------------------------------------------------------------------------ notices

-- The companies whose workers get it. Empty means all companies.
alter table public.notices add column company_ids uuid[];

create or replace function public.sign_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.created_by_name := (select full_name from public.profiles where id = auth.uid());
  new.company_ids := case when auth.uid() is not null and not public.sees_all_companies() then public.my_company_ids() end;
  return new;
end $$;

create policy "own companies only" on public.notices as restrictive for select to authenticated
  using ((select public.sees_all_companies()) or company_ids is null or company_ids && (select public.my_company_ids())::uuid[]);
create policy "own companies only, to change" on public.notices as restrictive for update to authenticated
  using ((select public.sees_all_companies()) or company_ids <@ (select public.my_company_ids())::uuid[]);
create policy "own companies only, to delete" on public.notices as restrictive for delete to authenticated
  using ((select public.sees_all_companies()) or company_ids <@ (select public.my_company_ids())::uuid[]);

create or replace view public.notice_audience with (security_invoker = true) as
select n.id as notice_id, w.id as worker_id, w.worker_code, w.full_name as worker_name, r.read_at
from public.notices n
cross join public.workers w
left join public.notice_reads r on r.notice_id = n.id and r.worker_id = w.id
left join public.packages np on np.id = n.package_id
cross join lateral (
  select array_agg(p.code) as codes, array_agg(distinct p.site) filter (where p.site is not null) as sites
  from public.packages p
  where p.code = any (w.packages)
    or exists (
      select 1 from public.attendance_logs l
      where l.worker_id = w.id and l.package_id = p.id and l.clock_out_at is null and not l.missed_clock_out
    )
) held
where r.read_at is not null
  or (w.is_active
    and (n.company_ids is null or exists (
      select 1 from public.companies c where c.id = any (n.company_ids) and c.name in (w.named_employer, w.payout_company)
    ))
    and case
      when n.package_id is not null then np.code = any (held.codes)
      -- The site label on a worker counts only when their packages have no site.
      when n.site is not null then n.site = any (coalesce(held.sites, w.sites))
      else true
    end);

drop view public.notices_report;
create view public.notices_report with (security_invoker = true) as
select n.*, p.name as package_name, p.site as package_site,
  n.ended_at is null and (n.ends_on is null or n.ends_on >= (now() at time zone 'Asia/Singapore')::date) as is_shown,
  (select count(*) from public.notice_audience a where a.notice_id = n.id)::int as audience_count,
  (select count(*) from public.notice_reads r where r.notice_id = n.id)::int as read_count,
  -- Their names, or nothing when it is for all companies.
  case when n.company_ids is not null then
    array(select c.name from public.companies c where c.id = any (n.company_ids) order by c.name) end as companies
from public.notices n
left join public.packages p on p.id = n.package_id;
revoke all on public.notices_report from anon, authenticated;
grant all on public.notices_report to service_role;
grant select on public.notices_report to authenticated;

-- ------------------------------------------------------------------- shared phones

-- Two admins can each look after one of the two workers. Each has their own OK.
alter table public.device_alerts add column other_seen_at timestamptz;
update public.device_alerts set other_seen_at = seen_at where kind = 'shared';

create function public.mark_device_alert() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_all boolean := auth.uid() is null or public.sees_all_companies();
  v_first boolean := v_all or exists (
    select 1 from public.workers w where w.id = old.worker_id and array[w.named_employer, w.payout_company] && public.my_companies());
  v_other boolean := v_all or exists (
    select 1 from public.workers w where w.id = old.other_worker_id and array[w.named_employer, w.payout_company] && public.my_companies());
begin
  if v_other then new.other_seen_at := coalesce(old.other_seen_at, new.seen_at); end if;
  new.seen_at := case when v_first then coalesce(old.seen_at, new.seen_at) else old.seen_at end;
  return new;
end $$;
create trigger mark_device_alert before update of seen_at on public.device_alerts
  for each row execute function public.mark_device_alert();

-- The worker that this admin sees comes first. One they do not see has no name here.
create or replace view public.device_alerts_report with (security_invoker = true) as
select a.id, a.kind,
  case when w.id is not null then a.worker_id else a.other_worker_id end as worker_id,
  case when w.id is not null and o.id is not null then a.other_worker_id end as other_worker_id,
  a.device_id, a.label, a.at,
  case when w.id is not null then a.seen_at else a.other_seen_at end as seen_at,
  coalesce(w.worker_code, o.worker_code) as worker_code,
  coalesce(w.full_name, o.full_name) as worker_name,
  case when w.id is not null then o.worker_code end as other_worker_code,
  case when w.id is not null then o.full_name end as other_worker_name
from public.device_alerts a
left join public.workers w on w.id = a.worker_id
left join public.workers o on o.id = a.other_worker_id
where w.id is not null or o.id is not null;

-- ------------------------------------------------------ companies for the filters

create or replace view public.attendance_report with (security_invoker = true) as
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

create or replace view public.leave_report with (security_invoker = true) as
select r.*, w.worker_code, w.full_name as worker_name, w.trade, w.packages, w.sub_packages, w.named_employer, w.payout_company
from public.leave_requests r join public.workers w on w.id = r.worker_id;

create or replace view public.certificates_report with (security_invoker = true) as
select c.*, p.name as certificate, w.worker_code, w.full_name as worker_name, w.trade, w.is_active as worker_is_active, w.named_employer, w.payout_company
from public.certificates c
join public.permits p on p.id = c.permit_id
join public.workers w on w.id = c.worker_id;

create or replace view public.ppe_report with (security_invoker = true) as
select
  i.*,
  w.worker_code,
  w.full_name as worker_name,
  w.trade,
  w.is_active as worker_is_active,
  p.name as item_name,
  s.name as sub_item_name,
  w.named_employer,
  w.payout_company
from public.ppe_issues i
join public.workers w on w.id = i.worker_id
join public.ppe_items p on p.id = i.ppe_item_id
left join public.ppe_sub_items s on s.id = i.ppe_sub_item_id;

revoke execute on function public.own_companies_only(), public.keep_own_company(), public.keep_shared_lists(), public.mark_device_alert()
  from public, anon, authenticated;
