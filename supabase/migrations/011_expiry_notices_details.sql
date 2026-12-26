-- Expiry dates of permits, notices to workers, and workers reporting wrong details.
-- Safe to run while the earlier version of the app is still live.

-- ---------------------------------------------------------------- expiry dates

alter table public.workers
  add column wp_expires_on date,
  -- The last valid day of each permit by name, such as {"Hot Work": "2027-03-31"}. A permit left out has no date recorded.
  add column permit_expiry jsonb not null default '{}';
grant select (wp_expires_on, permit_expiry), insert (wp_expires_on, permit_expiry), update (wp_expires_on, permit_expiry)
  on public.workers to authenticated;

-- A permit that the worker no longer has takes its date with it.
create function public.keep_permit_expiry() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.permit_expiry := coalesce((
    select jsonb_object_agg(e.key, to_char(e.value::date, 'YYYY-MM-DD'))
    from jsonb_each_text(new.permit_expiry) e
    where e.key = any (new.permits) and e.value is not null
  ), '{}');
  return new;
end $$;
create trigger keep_permit_expiry before insert or update of permits, permit_expiry on public.workers
  for each row execute function public.keep_permit_expiry();

-- Renames the permit and its date in one step, so that the trigger above keeps the date.
create function public.rename_worker_permit() returns trigger
language plpgsql set search_path = '' as $$
begin
  update public.workers
  set permits = array_replace(permits, old.name, new.name),
      permit_expiry = case
        when permit_expiry ? old.name
          then (permit_expiry - old.name) || jsonb_build_object(new.name, permit_expiry -> old.name)
        else permit_expiry
      end
  where permits @> array[old.name];
  return null;
end $$;
drop trigger rename_permit on public.permits;
create trigger rename_permit after update of name on public.permits
  for each row when (old.name <> new.name) execute function public.rename_worker_permit();
revoke execute on function public.keep_permit_expiry(), public.rename_worker_permit() from public, anon, authenticated;

-- Every recorded expiry date of the active workers.
create view public.document_expiry with (security_invoker = true) as
select w.id as worker_id, w.worker_code, w.full_name as worker_name,
  null::text as permit, -- empty for the work permit
  w.wp_expires_on as expires_on
from public.workers w
where w.is_active and w.wp_expires_on is not null
union all
select w.id, w.worker_code, w.full_name, e.key, e.value::date
from public.workers w cross join lateral jsonb_each_text(w.permit_expiry) e
where w.is_active;

-- --------------------------------------------------------------------- notices

create table public.notices (
  id uuid primary key default gen_random_uuid(),
  body text not null check (btrim(body) <> '' and length(body) <= 500),
  -- An admin's own translations. A worker sees the English where there is none.
  body_bn text check (length(body_bn) <= 500),
  body_ta text check (length(body_ta) <= 500),
  body_zh text check (length(body_zh) <= 500),
  -- For one site or one package. Without either it is for everyone.
  site text references public.sites (name) on update cascade on delete restrict,
  package_id uuid references public.packages (id) on delete restrict,
  -- The last day it is shown. Empty means until an admin takes it down.
  ends_on date,
  ended_at timestamptz,
  created_by uuid references public.profiles (id) on delete set null,
  created_by_name text,
  created_at timestamptz not null default now(),
  check (site is null or package_id is null)
);
create index notices_site_idx on public.notices (site);
create index notices_package_idx on public.notices (package_id);
create index notices_created_by_idx on public.notices (created_by);

create table public.notice_reads (
  notice_id uuid not null references public.notices (id) on delete cascade,
  worker_id uuid not null references public.workers (id) on delete cascade,
  read_at timestamptz not null default now(),
  primary key (notice_id, worker_id)
);
create index notice_reads_worker_idx on public.notice_reads (worker_id);

create function public.sign_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  new.created_by := auth.uid();
  new.created_by_name := (select full_name from public.profiles where id = auth.uid());
  return new;
end $$;
create trigger sign_notice before insert on public.notices
  for each row execute function public.sign_notice();
revoke execute on function public.sign_notice() from public, anon, authenticated;

-- Who each notice is for, and when they read it. Someone clocked in on a package
-- that is not theirs also gets its notices. A reader stays listed after moving on.
create view public.notice_audience with (security_invoker = true) as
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
  or (w.is_active and case
    when n.package_id is not null then np.code = any (held.codes)
    -- The site label on a worker counts only when their packages have no site.
    when n.site is not null then n.site = any (coalesce(held.sites, w.sites))
    else true
  end);

create view public.notices_report with (security_invoker = true) as
select n.*, p.name as package_name, p.site as package_site,
  n.ended_at is null and (n.ends_on is null or n.ends_on >= (now() at time zone 'Asia/Singapore')::date) as is_shown,
  (select count(*) from public.notice_audience a where a.notice_id = n.id)::int as audience_count,
  (select count(*) from public.notice_reads r where r.notice_id = n.id)::int as read_count
from public.notices n
left join public.packages p on p.id = n.package_id;

-- --------------------------------------------------- "Something is wrong" reports

create table public.detail_reports (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  note text not null check (btrim(note) <> '' and length(note) <= 300),
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references public.profiles (id) on delete set null,
  resolved_by_name text,
  reply text check (length(reply) <= 300)
);
create index detail_reports_worker_idx on public.detail_reports (worker_id, created_at);
create index detail_reports_resolved_by_idx on public.detail_reports (resolved_by);
create unique index detail_reports_one_open_idx on public.detail_reports (worker_id) where resolved_at is null;

-- The messages are shown to people as they are (error code P0001).
create function public.resolve_detail_report(p_id uuid, p_reply text default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can decide this.' using errcode = '42501';
  end if;
  update public.detail_reports
  set resolved_at = now(),
      resolved_by = auth.uid(),
      resolved_by_name = (select full_name from public.profiles where id = auth.uid()),
      reply = nullif(btrim(p_reply), '')
  where id = p_id and resolved_at is null;
  if not found then
    raise exception 'Another admin has already closed this. Refresh the page.';
  end if;
end $$;
revoke execute on function public.resolve_detail_report(uuid, text) from public, anon, authenticated;
grant execute on function public.resolve_detail_report(uuid, text) to authenticated;

create view public.detail_reports_report with (security_invoker = true) as
select d.*, w.worker_code, w.full_name as worker_name
from public.detail_reports d join public.workers w on w.id = d.worker_id;

-- ---------------------------------------------------------------------- access

alter table public.notices enable row level security;
alter table public.notice_reads enable row level security;
alter table public.detail_reports enable row level security;
create policy "admins read notices" on public.notices for select to authenticated using ((select public.is_admin()));
create policy "admins post notices" on public.notices for insert to authenticated with check ((select public.is_admin()));
create policy "admins end notices" on public.notices for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins read notice reads" on public.notice_reads for select to authenticated using ((select public.is_admin()));
create policy "admins read detail reports" on public.detail_reports for select to authenticated using ((select public.is_admin()));

revoke all on public.document_expiry, public.notices, public.notice_reads, public.notice_audience, public.notices_report,
  public.detail_reports, public.detail_reports_report from anon, authenticated;
grant all on public.document_expiry, public.notices, public.notice_reads, public.notice_audience, public.notices_report,
  public.detail_reports, public.detail_reports_report to service_role;
grant select on public.document_expiry, public.notices, public.notice_reads, public.notice_audience, public.notices_report,
  public.detail_reports, public.detail_reports_report to authenticated;
grant insert (body, body_bn, body_ta, body_zh, site, package_id, ends_on) on public.notices to authenticated;
-- The words cannot change once people have read them. An admin takes the notice down and posts another.
grant update (ended_at) on public.notices to authenticated;
