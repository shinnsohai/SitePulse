-- Several permits and packages for each worker, several photos for each PPE
-- item, and one field for trade and designation.

create table public.permits (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (name = btrim(name) and name <> ''),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index permits_name_any_case_idx on public.permits (lower(name));

alter table public.workers
  add column permits text[] not null default '{}',
  add column packages text[] not null default '{}'; -- package codes

-- Typed permits become list entries, split at commas and semicolons.
insert into public.permits (name)
select distinct on (lower(n)) n
from public.workers, lateral (select btrim(x) as n from regexp_split_to_table(permit_list, '[;,\n]') x) typed
where n <> ''
order by lower(n), n collate "C";
update public.workers w
set permits = coalesce((
  select array_agg(held.name order by held.position)
  from (
    select p.name, min(typed.position) as position
    from regexp_split_to_table(w.permit_list, '[;,\n]') with ordinality as typed (n, position)
    join public.permits p on lower(p.name) = lower(btrim(typed.n))
    group by p.name
  ) held
), '{}')
where w.permit_list is not null;
alter table public.workers drop column permit_list;

-- Trade and designation are now one field. A designation fills an empty trade.
-- The old column stays, unused, because it may differ from a trade already set.
insert into public.trades (name)
select distinct on (lower(btrim(designation))) btrim(designation)
from public.workers
where trade is null and btrim(designation) <> ''
order by lower(btrim(designation)), btrim(designation) collate "C"
on conflict do nothing;
update public.workers w set trade = t.name
from public.trades t
where w.trade is null and lower(btrim(w.designation)) = lower(t.name);
comment on column public.workers.designation is 'No longer used: merged into trade. Drop it once checked.';

-- Keep the names on workers true to their lists.
create or replace function public.check_worker_lists() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.sites) v where not exists (select 1 from public.sites s where s.name = v))
    or exists (select 1 from unnest(new.permits) v where not exists (select 1 from public.permits p where p.name = v))
    or exists (select 1 from unnest(new.packages) v where not exists (select 1 from public.packages p where p.code = v))
  then
    raise exception 'A site, permit or package is not in the list' using errcode = '23503';
  end if;
  return new;
end $$;
drop trigger check_worker_lists on public.workers;
create trigger check_worker_lists before insert or update of sites, permits, packages on public.workers
  for each row execute function public.check_worker_lists();

-- Arguments: the workers column, and the list's own column it holds (name if left out).
create or replace function public.keep_worker_lists() returns trigger
language plpgsql set search_path = '' as $$
declare
  key text := coalesce(tg_argv[1], 'name');
  old_value text := to_jsonb(old) ->> key;
  used boolean;
begin
  if tg_op = 'DELETE' then
    execute format('select exists (select 1 from public.workers where %I @> array[$1])', tg_argv[0])
      into used using old_value;
    if used then
      raise exception '% is in use', old_value using errcode = '23503';
    end if;
    return old;
  end if;
  execute format(
    'update public.workers set %1$I = array_replace(%1$I, $1, $2) where %1$I @> array[$1]', tg_argv[0]
  ) using old_value, to_jsonb(new) ->> key;
  return null;
end $$;
create trigger rename_permit after update of name on public.permits
  for each row when (old.name <> new.name) execute function public.keep_worker_lists('permits');
create trigger delete_permit before delete on public.permits
  for each row execute function public.keep_worker_lists('permits');
create trigger rename_worker_package after update of code on public.packages
  for each row when (old.code <> new.code) execute function public.keep_worker_lists('packages', 'code');
create trigger delete_worker_package before delete on public.packages
  for each row execute function public.keep_worker_lists('packages', 'code');

alter table public.permits enable row level security;
create policy "admins manage permits" on public.permits for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.permits from anon, authenticated;
grant all on public.permits to service_role;
grant select, insert, update, delete on public.permits to authenticated;
grant select (permits, packages), insert (permits, packages), update (permits, packages)
  on public.workers to authenticated;

-- Several photos for each PPE record.
drop view public.ppe_report;
alter table public.ppe_issues
  add column photos text[] not null default '{}',
  add column damage_photos text[] not null default '{}';
update public.ppe_issues set
  photos = array_remove(array[photo_url], null),
  damage_photos = array_remove(array[damage_photo_url], null);
alter table public.ppe_issues drop column photo_url, drop column damage_photo_url;
create view public.ppe_report with (security_invoker = true) as
select
  i.*,
  w.worker_code,
  w.full_name as worker_name,
  w.trade,
  w.is_active as worker_is_active,
  p.name as item_name,
  s.name as sub_item_name
from public.ppe_issues i
join public.workers w on w.id = i.worker_id
join public.ppe_items p on p.id = i.ppe_item_id
left join public.ppe_sub_items s on s.id = i.ppe_sub_item_id;
revoke all on public.ppe_report from anon, authenticated;
grant all on public.ppe_report to service_role;
grant select on public.ppe_report to authenticated;
