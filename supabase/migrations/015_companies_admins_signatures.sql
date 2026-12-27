-- Companies with logos, a Super Admin role, and saved e-signs.
-- The earlier version of the app keeps working after this, except that it cannot save an
-- employer that is not one of the companies yet. So deploy the new version soon after.

-- --------------------------------------------------------------------- roles

alter table public.profiles
  drop constraint profiles_role_check,
  add constraint profiles_role_check check (role in ('admin', 'site_admin', 'super_admin')),
  -- They still use a password that a Super Admin set. Until they choose their own, they are
  -- not treated as an admin.
  add column must_change_password boolean not null default false;

-- The first admin account becomes the first Super Admin.
update public.profiles set role = 'super_admin'
where id = (select id from public.profiles order by created_at, id limit 1);

create or replace function public.is_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (
    select 1 from public.profiles
    where id = (select auth.uid()) and role in ('admin', 'site_admin', 'super_admin') and not must_change_password
  );
$$;

create function public.is_super_admin() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.profiles where id = (select auth.uid()) and role = 'super_admin' and not must_change_password);
$$;
revoke all on function public.is_super_admin() from public, anon, authenticated;
grant execute on function public.is_super_admin() to authenticated, service_role;

-- Without a Super Admin nobody could add one again.
create function public.keep_a_super_admin() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.role = 'super_admin' and (tg_op = 'DELETE' or new.role <> 'super_admin') then
    perform pg_advisory_xact_lock(hashtext('keep_a_super_admin')); -- two at once must not remove each other
    if not exists (select 1 from public.profiles where role = 'super_admin' and id <> old.id) then
      raise exception 'There must be at least one Super Admin' using errcode = 'P0001';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;
create trigger keep_a_super_admin before delete or update of role on public.profiles
  for each row execute function public.keep_a_super_admin();

-- ----------------------------------------------------------------- companies

create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (name = btrim(name) and name <> '' and char_length(name) <= 120),
  logo text, -- path in the company-logos bucket
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index companies_name_any_case_idx on public.companies (lower(name));

-- The employers typed so far become the first companies. Capitals win over lower case.
update public.workers set named_employer = nullif(left(btrim(named_employer), 120), '')
where named_employer is distinct from nullif(left(btrim(named_employer), 120), '');
update public.workers set named_employer = btrim(named_employer) where named_employer <> btrim(named_employer);
insert into public.companies (name)
select distinct on (lower(named_employer)) named_employer from public.workers
where named_employer is not null
order by lower(named_employer), named_employer collate "C";
update public.workers w set named_employer = c.name from public.companies c
where lower(w.named_employer) = lower(c.name) and w.named_employer <> c.name;

-- named_employer is the Work Permit company. The payout company is the one on the timecard.
alter table public.workers
  add constraint workers_named_employer_fkey foreign key (named_employer)
    references public.companies (name) on update cascade on delete restrict,
  add column payout_company text constraint workers_payout_company_fkey
    references public.companies (name) on update cascade on delete restrict;
update public.workers set payout_company = named_employer where named_employer is not null;
create index workers_named_employer_idx on public.workers (named_employer);
create index workers_payout_company_idx on public.workers (payout_company);

create function public.default_payout_company() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.payout_company := coalesce(new.payout_company, new.named_employer);
  return new;
end $$;
create trigger default_payout_company before insert on public.workers
  for each row execute function public.default_payout_company();

grant select (payout_company), insert (payout_company), update (payout_company) on public.workers to authenticated;

alter table public.companies enable row level security;
create policy "admins read companies" on public.companies for select to authenticated using ((select public.is_admin()));
create policy "super admins add companies" on public.companies for insert to authenticated with check ((select public.is_super_admin()));
create policy "super admins change companies" on public.companies for update to authenticated
  using ((select public.is_super_admin())) with check ((select public.is_super_admin()));
create policy "super admins delete companies" on public.companies for delete to authenticated using ((select public.is_super_admin()));
revoke all on public.companies from anon, authenticated;
grant all on public.companies to service_role;
grant select, insert, update, delete on public.companies to authenticated;

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('company-logos', 'company-logos', false, 1048576, array['image/png']) on conflict (id) do nothing;
create policy "admins read company logos" on storage.objects for select to authenticated
  using (bucket_id = 'company-logos' and (select public.is_admin()));

-- ------------------------------------------------------------------- e-signs

-- One row for each drawing. The newest is the one in use. Drawings never change, so a
-- day that is signed can point at the one it was signed with.
create table public.signatures (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid references public.workers (id) on delete cascade,
  admin_id uuid references public.profiles (id) on delete set null,
  owner_name text not null default '', -- stays when the admin's account is removed
  file text not null unique, -- path in the signatures bucket
  created_at timestamptz not null default clock_timestamp(),
  constraint signatures_one_owner check (num_nonnulls(worker_id, admin_id) <= 1)
);
create index signatures_worker_idx on public.signatures (worker_id, created_at desc);
create index signatures_admin_idx on public.signatures (admin_id, created_at desc);

create function public.name_signature() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if num_nonnulls(new.worker_id, new.admin_id) <> 1 then
    raise exception 'An e-sign belongs to one worker or one admin' using errcode = '23514';
  end if;
  new.owner_name := coalesce(
    (select full_name from public.workers where id = new.worker_id),
    (select full_name from public.profiles where id = new.admin_id), '');
  return new;
end $$;
create trigger name_signature before insert on public.signatures
  for each row execute function public.name_signature();

create function public.keep_signature() returns trigger
language plpgsql set search_path = '' as $$
begin
  if (new.file, new.worker_id, new.owner_name, new.created_at) is distinct from (old.file, old.worker_id, old.owner_name, old.created_at)
    or (new.admin_id is distinct from old.admin_id and new.admin_id is not null)
  then
    raise exception 'An e-sign cannot be changed, only replaced' using errcode = 'P0001';
  end if;
  return new;
end $$;
create trigger keep_signature before update on public.signatures
  for each row execute function public.keep_signature();

-- Only the server touches e-signs. Admins can see that a worker has one, and since when.
alter table public.signatures enable row level security;
create policy "admins see which workers have an e-sign" on public.signatures for select to authenticated
  using (worker_id is not null and (select public.is_admin()));
revoke all on public.signatures from anon, authenticated;
grant all on public.signatures to service_role;
grant select (id, worker_id, created_at) on public.signatures to authenticated;

-- No policy: nobody reads this bucket directly.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('signatures', 'signatures', false, 204800, array['image/png']) on conflict (id) do nothing;

revoke all on function public.keep_a_super_admin(), public.default_payout_company(), public.name_signature(), public.keep_signature()
  from public, anon, authenticated;
