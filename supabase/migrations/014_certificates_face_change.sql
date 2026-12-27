-- Permits become certificates with files, checks and history, and workers can send a new face.
-- Safe to run while the earlier version of the app is still live.

-- ---------------------------------------------------------------- certificates

-- The table "permits" stays as the list of certificate names. Each row here is one copy
-- that a worker holds, held before, or has sent to be checked.
create table public.certificates (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  permit_id uuid not null references public.permits (id),
  expires_on date, -- the last valid day; empty and not "no expiry" means not recorded
  no_expiry boolean not null default false,
  files text[] not null default '{}' constraint certificates_files_check check (cardinality(files) <= 6),
  status text not null default 'Accepted' check (status in ('Waiting', 'Accepted', 'Rejected')),
  sent_by_worker boolean not null default false,
  added_by_name text,
  decided_at timestamptz,
  decided_by_name text,
  decision_note text check (char_length(decision_note) <= 300),
  ended_at timestamptz, -- when a newer copy replaced it or an admin removed it
  created_at timestamptz not null default clock_timestamp(),
  constraint certificates_expiry_check check (not (no_expiry and expires_on is not null))
);
create unique index certificates_one_current on public.certificates (worker_id, permit_id) where status = 'Accepted' and ended_at is null;
create unique index certificates_one_waiting on public.certificates (worker_id, permit_id) where status = 'Waiting';
create index certificates_permit on public.certificates (permit_id);

insert into public.certificates (worker_id, permit_id, expires_on)
select w.id, p.id, (w.permit_expiry ->> p.name)::date
from public.workers w join public.permits p on p.name = any (w.permits);

-- permits and permit_expiry on the worker repeat what they hold now, for lists, filters and the CSV.
-- In permit_expiry, "none" means that it has no expiry.
create or replace function public.keep_permit_expiry() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.permit_expiry := coalesce((
    select jsonb_object_agg(e.key, case when e.value = 'none' then 'none' else to_char(e.value::date, 'YYYY-MM-DD') end)
    from jsonb_each_text(new.permit_expiry) e
    where e.key = any (new.permits) and e.value is not null
  ), '{}');
  return new;
end $$;

-- From the worker to their certificates, when an admin saves the worker form or imports a file.
create function public.certificates_from_worker() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  -- Deeper means that a certificate or a renamed permit changed the worker, so both are in step already.
  if pg_trigger_depth() > 1 then return null; end if;
  update public.certificates c set ended_at = now()
  from public.permits p
  where p.id = c.permit_id and c.worker_id = new.id and c.status = 'Accepted' and c.ended_at is null
    and p.name <> all (new.permits);
  update public.certificates c
  set no_expiry = coalesce(new.permit_expiry ->> p.name, '') = 'none',
      expires_on = nullif(new.permit_expiry ->> p.name, 'none')::date
  from public.permits p
  where p.id = c.permit_id and c.worker_id = new.id and c.status = 'Accepted' and c.ended_at is null
    and (c.no_expiry, c.expires_on) is distinct from
        (coalesce(new.permit_expiry ->> p.name, '') = 'none', nullif(new.permit_expiry ->> p.name, 'none')::date);
  insert into public.certificates (worker_id, permit_id, no_expiry, expires_on)
  select new.id, p.id, coalesce(new.permit_expiry ->> p.name, '') = 'none', nullif(new.permit_expiry ->> p.name, 'none')::date
  from public.permits p
  where p.name = any (new.permits) and not exists (
    select 1 from public.certificates c
    where c.worker_id = new.id and c.permit_id = p.id and c.status = 'Accepted' and c.ended_at is null
  );
  return null;
end $$;
create trigger certificates_from_worker after insert or update of permits, permit_expiry on public.workers
  for each row execute function public.certificates_from_worker();

create function public.check_certificate() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  admin_name text := (select full_name from public.profiles where id = auth.uid());
begin
  if tg_op = 'INSERT' then
    new.added_by_name := admin_name;
  elsif new.status <> old.status then
    if old.status <> 'Waiting' then
      raise exception 'This certificate is already decided' using errcode = 'P0001';
    end if;
    new.decided_at := now();
    new.decided_by_name := admin_name;
  end if;
  -- A newer copy replaces the one held until now, which stays as history.
  if new.status = 'Accepted' and new.ended_at is null then
    update public.certificates set ended_at = now()
    where worker_id = new.worker_id and permit_id = new.permit_id and id <> new.id
      and status = 'Accepted' and ended_at is null;
  end if;
  return new;
end $$;
create trigger check_certificate before insert or update on public.certificates
  for each row execute function public.check_certificate();

-- From a certificate back to the worker.
create function public.worker_from_certificates() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  worker uuid := case when tg_op = 'DELETE' then old.worker_id else new.worker_id end;
begin
  if pg_trigger_depth() > 1 then return null; end if;
  update public.workers w set
    permits = coalesce((
      select array_agg(p.name order by p.name) from public.certificates c join public.permits p on p.id = c.permit_id
      where c.worker_id = worker and c.status = 'Accepted' and c.ended_at is null
    ), '{}'),
    permit_expiry = coalesce((
      select jsonb_object_agg(p.name, case when c.no_expiry then 'none' else c.expires_on::text end)
      from public.certificates c join public.permits p on p.id = c.permit_id
      where c.worker_id = worker and c.status = 'Accepted' and c.ended_at is null and (c.no_expiry or c.expires_on is not null)
    ), '{}')
  where w.id = worker;
  return null;
end $$;
create trigger worker_from_certificates after insert or update or delete on public.certificates
  for each row execute function public.worker_from_certificates();
revoke execute on function public.certificates_from_worker(), public.check_certificate(), public.worker_from_certificates()
  from public, anon, authenticated;

create view public.certificates_report with (security_invoker = true) as
select c.*, p.name as certificate, w.worker_code, w.full_name as worker_name, w.trade, w.is_active as worker_is_active
from public.certificates c
join public.permits p on p.id = c.permit_id
join public.workers w on w.id = c.worker_id;

-- Certificates without expiry have no date to warn about.
create or replace view public.document_expiry with (security_invoker = true) as
select w.id as worker_id, w.worker_code, w.full_name as worker_name,
  null::text as permit, -- empty for the work permit
  w.wp_expires_on as expires_on
from public.workers w
where w.is_active and w.wp_expires_on is not null
union all
select w.id, w.worker_code, w.full_name, p.name, c.expires_on
from public.certificates c
join public.workers w on w.id = c.worker_id
join public.permits p on p.id = c.permit_id
where w.is_active and c.status = 'Accepted' and c.ended_at is null and c.expires_on is not null;

alter table public.certificates enable row level security;
create policy "admins manage certificates" on public.certificates for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.certificates, public.certificates_report from anon, authenticated;
grant all on public.certificates, public.certificates_report to service_role;
grant select, delete on public.certificates to authenticated;
grant insert (worker_id, permit_id, expires_on, no_expiry, files) on public.certificates to authenticated;
grant update (expires_on, no_expiry, files, status, decision_note, ended_at) on public.certificates to authenticated;
grant select on public.certificates_report to authenticated;

-- Private: the server gives out links, to upload one file and to read.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('certificates', 'certificates', false, 5242880, array['image/jpeg', 'application/pdf'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
create policy "admins read certificates" on storage.objects for select to authenticated
  using (bucket_id = 'certificates' and (select public.is_admin()));

-- ----------------------------------------------------------------- face change

-- A new face that a worker sent. The old one keeps working until an admin accepts it.
create table public.face_changes (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  descriptor jsonb, -- only while it waits
  photo text not null, -- object path inside the private face-captures bucket
  old_photo text, -- the face it replaced
  match_score numeric, -- how far it is from the old face; lower is closer
  status text not null default 'Waiting' check (status in ('Waiting', 'Accepted', 'Rejected')),
  decided_at timestamptz,
  decided_by_name text,
  decision_note text check (char_length(decision_note) <= 300),
  created_at timestamptz not null default now(),
  constraint face_changes_descriptor_check check (
    status <> 'Waiting' or (descriptor is not null and jsonb_typeof(descriptor) = 'array' and jsonb_array_length(descriptor) = 128)
  )
);
create unique index face_changes_one_waiting on public.face_changes (worker_id) where status = 'Waiting';
create index face_changes_worker on public.face_changes (worker_id, created_at desc);

create function public.decide_face_change() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if old.status <> 'Waiting' then
    raise exception 'This face is already decided' using errcode = 'P0001';
  end if;
  if new.status = 'Waiting' then return new; end if;
  if new.status = 'Accepted' then
    new.old_photo := (select face_reference_url from public.workers where id = new.worker_id);
    update public.workers
    set face_descriptor = old.descriptor, face_reference_url = new.photo, enrolled_at = now()
    where id = new.worker_id;
  end if;
  new.descriptor := null;
  new.decided_at := now();
  new.decided_by_name := (select full_name from public.profiles where id = auth.uid());
  return new;
end $$;
create trigger decide_face_change before update on public.face_changes
  for each row execute function public.decide_face_change();
revoke execute on function public.decide_face_change() from public, anon, authenticated;

create view public.face_changes_report with (security_invoker = true) as
select f.id, f.worker_id, f.photo, f.match_score, f.status, f.created_at,
  w.worker_code, w.full_name as worker_name, w.face_reference_url as current_photo
from public.face_changes f join public.workers w on w.id = f.worker_id;

alter table public.face_changes enable row level security;
create policy "admins read face changes" on public.face_changes for select to authenticated using ((select public.is_admin()));
create policy "admins decide face changes" on public.face_changes for update to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.face_changes, public.face_changes_report from anon, authenticated;
grant all on public.face_changes, public.face_changes_report to service_role;
grant select (id, worker_id, photo, old_photo, match_score, status, decided_at, decided_by_name, decision_note, created_at)
  on public.face_changes to authenticated;
grant update (status, decision_note) on public.face_changes to authenticated;
grant select on public.face_changes_report to authenticated;
