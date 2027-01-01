-- Kiosks: shared phones for workers who cannot clock on a phone of their own.
-- Safe to run while the earlier version of the app is still live. Nothing changes until an admin adds a kiosk.

create table public.kiosks (
  id uuid primary key default gen_random_uuid(),
  -- What is typed to sign in.
  code text not null unique check (code ~ '^[A-Z0-9][A-Z0-9_-]{2,29}$'),
  name text not null check (length(btrim(name)) between 1 and 80),
  pass_hash text not null,
  is_active boolean not null default true,
  failed_attempts int not null default 0,
  locked_until timestamptz,
  created_at timestamptz not null default now()
);

-- Workers clock into these only. Each has its own circle already.
create table public.kiosk_packages (
  kiosk_id uuid not null references public.kiosks (id) on delete cascade,
  package_id uuid not null references public.packages (id) on delete cascade,
  primary key (kiosk_id, package_id)
);
create index kiosk_packages_package_idx on public.kiosk_packages (package_id);

-- The phones that are signed in now. Without its row, a phone is signed out.
create table public.kiosk_phones (
  -- The same random ID that the browser has in worker_devices.
  device_id uuid primary key,
  kiosk_id uuid not null references public.kiosks (id) on delete cascade,
  session_id uuid not null unique default gen_random_uuid(),
  label text not null,
  signed_in_at timestamptz not null default now(),
  last_used_at timestamptz not null default now()
);
create index kiosk_phones_kiosk_idx on public.kiosk_phones (kiosk_id);

-- A kiosk finds workers of every company, so only admins of all companies see and change them.
do $$
declare
  t text;
begin
  foreach t in array array['kiosks', 'kiosk_packages', 'kiosk_phones'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('create policy "admins of all companies read" on public.%I for select to authenticated using ((select public.sees_all_companies()))', t);
    execute format('revoke all on public.%I from anon, authenticated', t);
    execute format('grant all on public.%I to service_role', t);
  end loop;
end $$;
-- Never the password or what keeps a phone signed in.
grant select (id, code, name, is_active, locked_until, created_at) on public.kiosks to authenticated;
grant select on public.kiosk_packages to authenticated;
grant select (device_id, kiosk_id, label, signed_in_at, last_used_at) on public.kiosk_phones to authenticated;

-- ------------------------------------------------------------ what admins change

create function public.kiosk_admin_only() returns void
language plpgsql stable security definer set search_path = '' as $$
begin
  if not public.sees_all_companies() then
    raise exception 'Only an admin who looks after all companies can change this.';
  end if;
end $$;

create function public.log_kiosk(p_action text, p_about text, p_changes jsonb default '[]') returns void
language sql security definer set search_path = '' as $$
  select public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, p_action,
    jsonb_build_array(jsonb_build_object('about', p_about, 'changes', p_changes)), null);
$$;

-- p_pass_hash is for a new kiosk only. Returns its ID.
create function public.save_kiosk(p_id uuid, p_code text, p_name text, p_packages uuid[], p_pass_hash text default null) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  c_fields constant text[] := array['code', 'name', 'packages'];
  v_id uuid := p_id;
  v_before jsonb;
  v_changes jsonb;
begin
  perform public.kiosk_admin_only();
  if coalesce(cardinality(p_packages), 0) = 0 then
    raise exception 'Choose at least one package.';
  end if;
  if p_id is null then
    insert into public.kiosks (code, name, pass_hash) values (p_code, p_name, p_pass_hash) returning id into v_id;
  else
    select jsonb_build_object('code', k.code, 'name', k.name, 'packages',
      (select jsonb_agg(p.name order by p.name) from public.kiosk_packages x join public.packages p on p.id = x.package_id where x.kiosk_id = k.id))
    into v_before from public.kiosks k where k.id = p_id for update;
    if not found then
      raise exception 'This kiosk is not in the list any more. Refresh the page.';
    end if;
    update public.kiosks set code = p_code, name = p_name where id = p_id;
    delete from public.kiosk_packages where kiosk_id = p_id;
  end if;
  insert into public.kiosk_packages (kiosk_id, package_id) select distinct v_id, x from unnest(p_packages) x;
  v_changes := public.log_diff(v_before, jsonb_build_object('code', p_code, 'name', p_name, 'packages',
    (select jsonb_agg(p.name order by p.name) from public.packages p where p.id = any (p_packages))), c_fields);
  if v_changes <> '[]' then
    perform public.log_kiosk(case when p_id is null then 'kiosk.added' else 'kiosk.edited' end, p_name, v_changes);
  end if;
  return v_id;
end $$;

-- Each of these also signs its phones out, except switching on.
create function public.set_kiosk_active(p_id uuid, p_active boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.kiosk_admin_only();
  update public.kiosks set is_active = p_active where id = p_id and is_active <> p_active returning name into v_name;
  if not p_active then delete from public.kiosk_phones where kiosk_id = p_id; end if;
  if v_name is not null then perform public.log_kiosk(case when p_active then 'kiosk.on' else 'kiosk.off' end, v_name); end if;
end $$;

create function public.set_kiosk_password(p_id uuid, p_pass_hash text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.kiosk_admin_only();
  update public.kiosks set pass_hash = p_pass_hash, failed_attempts = 0, locked_until = null where id = p_id returning name into v_name;
  if v_name is null then
    raise exception 'This kiosk is not in the list any more. Refresh the page.';
  end if;
  delete from public.kiosk_phones where kiosk_id = p_id;
  perform public.log_kiosk('kiosk.password_reset', v_name);
end $$;

create function public.delete_kiosk(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_name text;
begin
  perform public.kiosk_admin_only();
  delete from public.kiosks where id = p_id returning name into v_name;
  if v_name is not null then perform public.log_kiosk('kiosk.deleted', v_name); end if;
end $$;

create function public.sign_out_kiosk_phone(p_device uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_kiosk uuid;
  v_label text;
begin
  perform public.kiosk_admin_only();
  delete from public.kiosk_phones where device_id = p_device returning kiosk_id, label into v_kiosk, v_label;
  if v_kiosk is not null then
    perform public.log_kiosk('kiosk.phone_signed_out', (select name from public.kiosks where id = v_kiosk) || ', ' || v_label);
  end if;
end $$;

-- ------------------------------------------------------------- what a kiosk does

-- Counts as a try, like claim_login_attempt for workers: five wrong passwords lock it for 15 minutes.
create function public.claim_kiosk_login(p_code text) returns table (kiosk_id uuid, pass_hash text, is_locked boolean)
language plpgsql set search_path = '' as $$
declare
  k public.kiosks%rowtype;
begin
  select * into k from public.kiosks where code = p_code and is_active for update;
  if not found then return; end if;
  if k.locked_until > now() then
    return query select k.id, null::text, true;
    return;
  end if;
  if k.failed_attempts + 1 >= 5 then
    update public.kiosks set failed_attempts = 0, locked_until = now() + interval '15 minutes' where id = k.id;
  else
    update public.kiosks set failed_attempts = k.failed_attempts + 1, locked_until = null where id = k.id;
  end if;
  return query select k.id, k.pass_hash, false;
end $$;

-- After the right password. Returns what keeps this phone signed in.
create function public.start_kiosk_session(p_kiosk uuid, p_device uuid, p_label text) returns uuid
language plpgsql set search_path = '' as $$
declare
  v_session uuid;
begin
  update public.kiosks set failed_attempts = 0, locked_until = null where id = p_kiosk;
  delete from public.kiosk_phones where last_used_at < now() - interval '12 months';
  insert into public.kiosk_phones (device_id, kiosk_id, label) values (p_device, p_kiosk, p_label)
  on conflict (device_id) do update
  set kiosk_id = excluded.kiosk_id, label = excluded.label, session_id = gen_random_uuid(), signed_in_at = now(), last_used_at = now()
  returning session_id into v_session;
  return v_session;
end $$;

-- The two active workers whose enrolled faces are closest. Two, since a clear match needs a distance to the next one.
create function public.nearest_faces(p_face jsonb) returns table (worker_id uuid, distance double precision)
language sql stable set search_path = '' as $$
  with live as (
    select array(select x::double precision from jsonb_array_elements_text(p_face) with ordinality t(x, i) order by i) as v
  )
  select w.id, d.distance
  from public.workers w
  cross join live
  cross join lateral (
    select sqrt(sum(power(x::double precision - live.v[i], 2))) as distance
    from jsonb_array_elements_text(w.face_descriptor) with ordinality t(x, i)
  ) d
  where w.is_active and w.face_descriptor is not null
  order by d.distance, w.id limit 2;
$$;

-- By a part of the name, the start of the Worker ID, or exactly the last 4 characters of the FIN.
create function public.find_kiosk_workers(p_query text, p_limit int) returns table (id uuid, worker_code text, full_name text)
language sql stable set search_path = '' as $$
  with q as (select regexp_replace(btrim(lower(p_query)), '\s+', ' ', 'g') as t)
  select w.id, w.worker_code, w.full_name
  from public.workers w cross join q
  where length(q.t) >= 3 and w.is_active and (
    position(q.t in lower(w.full_name)) > 0
    or starts_with(lower(w.worker_code), q.t)
    or (length(q.t) = 4 and right(lower(w.fin), 4) = q.t)
  )
  order by lower(w.worker_code) = q.t desc, starts_with(lower(w.full_name), q.t) desc, w.full_name, w.worker_code
  limit p_limit;
$$;

-- ------------------------------------------------------------------------ phones

-- The name of the kiosk, when the clocking was made on one.
alter table public.clock_devices add column kiosk text;

-- As before, but a kiosk is never a new phone, and says nothing about the phones of a worker.
create or replace function public.mark_new_clock_device() returns trigger
language plpgsql set search_path = '' as $$
declare
  earlier uuid[] := array(
    select d.device_id
    from public.clock_devices d join public.attendance_logs l on l.id = d.log_id
    where l.worker_id = (select worker_id from public.attendance_logs where id = new.log_id) and d.kiosk is null
  );
begin
  new.is_new := new.kiosk is null and cardinality(earlier) > 0 and new.device_id <> all (earlier);
  return new;
end $$;

-- A phone that is a kiosk raises no alerts when workers sign in on it, such as to scan their face.
do $$
declare
  v_old text := pg_get_functiondef('public.record_device(uuid, uuid, text)'::regprocedure);
  v_new text := regexp_replace(v_old, '\nbegin\n', E'\nbegin\n  if exists (select 1 from public.kiosk_phones k where k.device_id = p_device_id) then return; end if;\n');
begin
  if v_new = v_old then raise exception 'record_device has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- ------------------------------------------------------------------------ rights

revoke all on function public.kiosk_admin_only(), public.log_kiosk(text, text, jsonb), public.save_kiosk(uuid, text, text, uuid[], text),
  public.set_kiosk_active(uuid, boolean), public.set_kiosk_password(uuid, text), public.delete_kiosk(uuid), public.sign_out_kiosk_phone(uuid),
  public.claim_kiosk_login(text), public.start_kiosk_session(uuid, uuid, text), public.nearest_faces(jsonb), public.find_kiosk_workers(text, int)
  from public, anon, authenticated;
grant execute on function public.save_kiosk(uuid, text, text, uuid[], text), public.set_kiosk_active(uuid, boolean),
  public.set_kiosk_password(uuid, text), public.delete_kiosk(uuid), public.sign_out_kiosk_phone(uuid) to authenticated;
grant execute on function public.claim_kiosk_login(text), public.start_kiosk_session(uuid, uuid, text), public.nearest_faces(jsonb),
  public.find_kiosk_workers(text, int) to service_role;
