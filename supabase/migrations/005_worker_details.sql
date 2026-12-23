-- Personal and employment details for each worker, with lists of sites and PPE
-- that admins keep. A worker holds the names of their sites and PPE, so one save
-- covers the whole worker; the triggers below keep those names true to the lists.

create table public.sites (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (name = btrim(name) and name <> ''),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index sites_name_any_case_idx on public.sites (lower(name));

create table public.ppe_items (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (name = btrim(name) and name <> ''),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index ppe_items_name_any_case_idx on public.ppe_items (lower(name));

-- Empty for workers added before this; admins fill them in.
alter table public.workers
  add column fin text constraint workers_fin_key unique,
  add column designation text,
  add column permit_list text,
  add column named_employer text,
  add column wp_no text,
  add column nationality text,
  add column date_of_birth date,
  add column passport_no text,
  add column sites text[] not null default '{}',
  add column ppe_issued text[] not null default '{}';

create function public.check_worker_lists() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.sites) v where not exists (select 1 from public.sites s where s.name = v))
    or exists (select 1 from unnest(new.ppe_issued) v where not exists (select 1 from public.ppe_items p where p.name = v))
  then
    raise exception 'A site or PPE item is not in the list' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger check_worker_lists before insert or update of sites, ppe_issued on public.workers
  for each row execute function public.check_worker_lists();

-- Passes a rename on to workers, and refuses to delete an item a worker has.
-- The argument is the workers column that holds the names.
create function public.keep_worker_lists() returns trigger
language plpgsql set search_path = '' as $$
declare
  used boolean;
begin
  if tg_op = 'DELETE' then
    execute format('select exists (select 1 from public.workers where %I @> array[$1])', tg_argv[0])
      into used using old.name;
    if used then
      raise exception '% is in use', old.name using errcode = '23503';
    end if;
    return old;
  end if;
  execute format(
    'update public.workers set %1$I = array_replace(%1$I, $1, $2) where %1$I @> array[$1]', tg_argv[0]
  ) using old.name, new.name;
  return null;
end $$;
create trigger rename_site after update of name on public.sites
  for each row when (old.name <> new.name) execute function public.keep_worker_lists('sites');
create trigger delete_site before delete on public.sites
  for each row execute function public.keep_worker_lists('sites');
create trigger rename_ppe after update of name on public.ppe_items
  for each row when (old.name <> new.name) execute function public.keep_worker_lists('ppe_issued');
create trigger delete_ppe before delete on public.ppe_items
  for each row execute function public.keep_worker_lists('ppe_issued');

alter table public.sites enable row level security;
alter table public.ppe_items enable row level security;
create policy "admins manage sites" on public.sites for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins manage ppe" on public.ppe_items for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.sites, public.ppe_items from anon, authenticated;
grant all on public.sites, public.ppe_items to service_role;
grant select, insert, update, delete on public.sites, public.ppe_items to authenticated;

grant
  select (fin, designation, permit_list, named_employer, wp_no, nationality, date_of_birth, passport_no, sites, ppe_issued),
  insert (fin, designation, permit_list, named_employer, wp_no, nationality, date_of_birth, passport_no, sites, ppe_issued),
  update (fin, designation, permit_list, named_employer, wp_no, nationality, date_of_birth, passport_no, sites, ppe_issued)
  on public.workers to authenticated;
