-- One record for each PPE item given to a worker, with its sub-category, issue
-- date, proof photo and any damage report. Replaces the list of names that
-- workers.ppe_issued held.

create table public.ppe_sub_items (
  id uuid primary key default gen_random_uuid(),
  ppe_item_id uuid not null references public.ppe_items (id) on delete cascade,
  name text not null check (name = btrim(name) and name <> ''),
  is_active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (id, ppe_item_id)
);
create unique index ppe_sub_items_name_any_case_idx on public.ppe_sub_items (ppe_item_id, lower(name));

create table public.ppe_issues (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete restrict,
  ppe_item_id uuid not null references public.ppe_items (id) on delete restrict,
  ppe_sub_item_id uuid,
  issued_on date, -- empty where it was never recorded
  photo_url text, -- object path inside the private ppe-photos bucket
  status text not null default 'In use' check (status in ('In use', 'Damaged', 'Returned')),
  -- The latest damage report. It stays after the item is replaced or returned.
  damage_note text,
  damage_photo_url text,
  damage_reported_at timestamptz,
  returned_at timestamptz,
  created_at timestamptz not null default now(),
  -- Both columns, so a sub-category always belongs to the item beside it.
  foreign key (ppe_sub_item_id, ppe_item_id) references public.ppe_sub_items (id, ppe_item_id) on delete restrict,
  check (status <> 'Damaged' or damage_reported_at is not null),
  check ((status = 'Returned') = (returned_at is not null))
);
create index ppe_issues_worker_idx on public.ppe_issues (worker_id);
create index ppe_issues_item_idx on public.ppe_issues (ppe_item_id);
create index ppe_issues_sub_item_idx on public.ppe_issues (ppe_sub_item_id);

insert into public.ppe_issues (worker_id, ppe_item_id)
select w.id, p.id
from public.workers w
cross join unnest(w.ppe_issued) as held (name)
join public.ppe_items p on p.name = held.name;

-- The records point at ppe_items by id, so names no longer need keeping in step.
drop trigger rename_ppe on public.ppe_items;
drop trigger delete_ppe on public.ppe_items;
drop trigger check_worker_lists on public.workers;
create or replace function public.check_worker_lists() returns trigger
language plpgsql set search_path = '' as $$
begin
  if exists (select 1 from unnest(new.sites) v where not exists (select 1 from public.sites s where s.name = v)) then
    raise exception 'A site is not in the list' using errcode = '23503';
  end if;
  return new;
end $$;
create trigger check_worker_lists before insert or update of sites on public.workers
  for each row execute function public.check_worker_lists();
alter table public.workers drop column ppe_issued;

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

alter table public.ppe_sub_items enable row level security;
alter table public.ppe_issues enable row level security;
create policy "admins manage ppe sub-categories" on public.ppe_sub_items for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
create policy "admins manage ppe records" on public.ppe_issues for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.ppe_sub_items, public.ppe_issues, public.ppe_report from anon, authenticated;
grant all on public.ppe_sub_items, public.ppe_issues, public.ppe_report to service_role;
grant select, insert, update, delete on public.ppe_sub_items, public.ppe_issues to authenticated;
grant select on public.ppe_report to authenticated;

-- Private, like the face photos: the server uploads, admins read by signed URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('ppe-photos', 'ppe-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
create policy "admins read ppe photos" on storage.objects for select to authenticated
  using (bucket_id = 'ppe-photos' and (select public.is_admin()));
