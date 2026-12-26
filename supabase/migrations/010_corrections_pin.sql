-- Workers ask for corrections, admins decide, and workers change their own PIN.
-- Safe to run while the earlier version of the app is still live.

-- ------------------------------------------------------------- corrections

alter table public.attendance_logs
  -- A day that an admin adds from a worker's request has no GPS.
  alter column clock_in_lat drop not null,
  alter column clock_in_lng drop not null,
  -- When an admin last approved other times than the clocked ones.
  add column corrected_at timestamptz;

create table public.attendance_corrections (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  -- Empty for a day with no record, until an admin approves it.
  log_id uuid references public.attendance_logs (id) on delete cascade,
  adds_day boolean not null default false,
  attendance_date date not null,
  shift text not null check (shift in ('Day', 'Night')),
  package_id uuid not null,
  sub_package_id uuid not null,
  asked_in_at timestamptz not null,
  asked_out_at timestamptz not null,
  reason text not null check (btrim(reason) <> '' and length(reason) <= 300),
  -- What the record said when the worker asked.
  original_in_at timestamptz,
  original_out_at timestamptz,
  original_flag_reason text,
  status text not null default 'Pending' check (status in ('Pending', 'Approved', 'Rejected')),
  -- What the admin approved, which may differ from what was asked.
  final_in_at timestamptz,
  final_out_at timestamptz,
  decided_at timestamptz,
  decided_by uuid references public.profiles (id) on delete set null,
  decided_by_name text,
  decision_note text check (length(decision_note) <= 300),
  created_at timestamptz not null default now(),
  foreign key (sub_package_id, package_id) references public.sub_packages (id, package_id) on delete restrict
);
create index attendance_corrections_log_idx on public.attendance_corrections (log_id);
create index attendance_corrections_worker_idx on public.attendance_corrections (worker_id, attendance_date);
create index attendance_corrections_package_idx on public.attendance_corrections (sub_package_id, package_id);
create index attendance_corrections_decided_by_idx on public.attendance_corrections (decided_by);
create unique index attendance_corrections_one_pending_idx
  on public.attendance_corrections (worker_id, attendance_date, coalesce(log_id, worker_id)) where status = 'Pending';

-- The messages below are shown to people as they are (error code P0001).
create function public.check_correction_times(
  p_worker_id uuid, p_log_id uuid, p_date date, p_shift text, p_in timestamptz, p_out timestamptz
) returns void
language plpgsql set search_path = '' as $$
declare
  local_in timestamp := p_in at time zone 'Asia/Singapore';
begin
  if p_in is null or p_out is null or p_out <= p_in or p_out >= p_in + interval '24 hours' then
    raise exception 'Check the times. The out time must be after the in time.';
  end if;
  if p_out > now() then
    raise exception 'The out time is in the future.';
  end if;
  if local_in::date <> p_date
    and not (p_shift = 'Night' and local_in::date = p_date + 1 and extract(hour from local_in) < 6) then
    raise exception 'The in time is not on this day.';
  end if;
  if exists (
    select 1 from public.attendance_logs l
    where l.worker_id = p_worker_id and l.id is distinct from p_log_id
      and l.clock_in_at < p_out
      -- A missed clock-out has no end, so only its start can clash.
      and coalesce(l.clock_out_at, case when l.missed_clock_out then l.clock_in_at + interval '1 minute' else 'infinity' end) > p_in
  ) then
    raise exception 'These times overlap another record.';
  end if;
end $$;

create function public.check_new_correction() returns trigger
language plpgsql set search_path = '' as $$
declare
  l public.attendance_logs%rowtype;
begin
  if new.log_id is not null then
    select * into l from public.attendance_logs where id = new.log_id and worker_id = new.worker_id;
    if not found then
      raise exception 'This record no longer exists.';
    end if;
    if l.clock_out_at is null and not l.missed_clock_out then
      raise exception 'You are still clocked in. Clock out first.';
    end if;
    new.attendance_date := l.attendance_date;
    new.shift := l.shift;
    new.package_id := l.package_id;
    new.sub_package_id := l.sub_package_id;
    new.original_in_at := l.clock_in_at;
    new.original_out_at := l.clock_out_at;
    new.original_flag_reason := l.flag_reason;
  end if;
  new.adds_day := new.log_id is null;
  if new.attendance_date < (now() at time zone 'Asia/Singapore')::date - 14 then
    raise exception 'This day is more than 14 days ago. Ask your supervisor.';
  end if;
  perform public.check_correction_times(new.worker_id, new.log_id, new.attendance_date, new.shift, new.asked_in_at, new.asked_out_at);
  return new;
end $$;
create trigger check_new_correction before insert on public.attendance_corrections
  for each row execute function public.check_new_correction();

-- Changes the record and the request together, once, whoever clicks first.
create function public.decide_correction(
  p_id uuid, p_approve boolean, p_in timestamptz default null, p_out timestamptz default null, p_note text default null
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.attendance_corrections%rowtype;
  v_in timestamptz;
  v_out timestamptz;
  v_log uuid;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can decide this.' using errcode = '42501';
  end if;
  select * into c from public.attendance_corrections where id = p_id for update;
  if not found or c.status <> 'Pending' then
    raise exception 'Another admin has already decided this. Refresh the page.';
  end if;
  if not p_approve and coalesce(btrim(p_note), '') = '' then
    raise exception 'Say why, so that the worker knows.';
  end if;

  if p_approve then
    v_in := coalesce(p_in, c.asked_in_at);
    v_out := coalesce(p_out, c.asked_out_at);
    v_log := c.log_id;
    perform public.check_correction_times(c.worker_id, c.log_id, c.attendance_date, c.shift, v_in, v_out);
    if v_log is null then
      insert into public.attendance_logs (
        worker_id, trade, attendance_date, shift, package_id, sub_package_id, package_unassigned,
        clock_in_at, clock_out_at, status, corrected_at
      )
      select c.worker_id, w.trade, c.attendance_date, c.shift, c.package_id, c.sub_package_id,
        cardinality(w.packages) > 0 and p.code <> all (w.packages), v_in, v_out, 'Completed', now()
      from public.workers w, public.packages p
      where w.id = c.worker_id and p.id = c.package_id
      returning id into v_log;
    else
      -- Only the missed clock-out is settled. Anything else that was flagged still is.
      update public.attendance_logs l
      set clock_in_at = v_in, clock_out_at = v_out, missed_clock_out = false, corrected_at = now(),
          flag_reason = r.rest, status = case when r.rest is null then 'Completed' else 'Flagged' end
      from (
        select string_agg(part, '; ') as rest
        from public.attendance_logs a, unnest(string_to_array(a.flag_reason, '; ')) part
        where a.id = v_log and part not like '%Missed Clock Out'
      ) r
      where l.id = v_log;
    end if;
  end if;

  update public.attendance_corrections
  set status = case when p_approve then 'Approved' else 'Rejected' end,
      log_id = coalesce(v_log, log_id),
      final_in_at = v_in,
      final_out_at = v_out,
      decided_at = now(),
      decided_by = auth.uid(),
      decided_by_name = (select full_name from public.profiles where id = auth.uid()),
      decision_note = nullif(btrim(p_note), '')
  where id = p_id;
end $$;

revoke execute on function public.check_new_correction(),
  public.check_correction_times(uuid, uuid, date, text, timestamptz, timestamptz),
  public.decide_correction(uuid, boolean, timestamptz, timestamptz, text) from public, anon, authenticated;
grant execute on function public.check_correction_times(uuid, uuid, date, text, timestamptz, timestamptz) to service_role;
grant execute on function public.decide_correction(uuid, boolean, timestamptz, timestamptz, text) to authenticated;

create view public.corrections_report with (security_invoker = true) as
select c.*, w.worker_code, w.full_name as worker_name, p.name as package_name, s.name as sub_package_name
from public.attendance_corrections c
join public.workers w on w.id = c.worker_id
join public.packages p on p.id = c.package_id
join public.sub_packages s on s.id = c.sub_package_id;

alter table public.attendance_corrections enable row level security;
create policy "admins read corrections" on public.attendance_corrections for select to authenticated
  using ((select public.is_admin()));
revoke all on public.attendance_corrections, public.corrections_report from anon, authenticated;
grant all on public.attendance_corrections, public.corrections_report to service_role;
grant select on public.attendance_corrections, public.corrections_report to authenticated;

-- Rebuilt for corrected_at, and the correction behind it.
drop view public.attendance_report;
create view public.attendance_report with (security_invoker = true) as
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
  ) as correction
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id
left join public.clock_devices di on di.log_id = l.id and di.side = 'in'
left join public.clock_devices dout on dout.log_id = l.id and dout.side = 'out';
revoke all on public.attendance_report from anon, authenticated;
grant all on public.attendance_report to service_role;
grant select on public.attendance_report to authenticated;

-- --------------------------------------------------------------------- PIN

alter table public.workers
  -- New workers replace the PIN they were given. Workers from before this may keep theirs.
  add column must_change_pin boolean not null default true,
  add column pin_changed_at timestamptz;
update public.workers set must_change_pin = false;

-- A PIN that the worker did not choose, such as a reset by an admin, must be replaced.
create function public.require_own_pin() returns trigger
language plpgsql set search_path = '' as $$
begin
  if new.pass_hash is distinct from old.pass_hash then
    new.must_change_pin := new.pin_changed_at is not distinct from old.pin_changed_at;
  end if;
  return new;
end $$;
create trigger require_own_pin before update of pass_hash on public.workers
  for each row execute function public.require_own_pin();
revoke execute on function public.require_own_pin() from public, anon, authenticated;
