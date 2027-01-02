-- Admins add, change and delete clockings. Each change is kept with who, when, why, before and after.
-- Safe to run while the earlier version of the app is still live.

create table public.attendance_changes (
  id uuid primary key default gen_random_uuid(),
  at timestamptz not null default clock_timestamp(),
  -- No link to profiles on purpose: an admin who was removed keeps their entries.
  admin_id uuid,
  admin_name text not null,
  kind text not null check (kind in ('Added', 'Changed', 'Deleted', 'Brought back')),
  -- The worker had asked for it.
  asked boolean not null default false,
  worker_id uuid not null references public.workers (id) on delete cascade,
  -- No link on purpose: the record can be deleted, and this stays.
  log_id uuid not null,
  -- The day of the record now, and before when it was moved.
  day date not null,
  old_day date,
  -- What was clocked: {day, shift, package, sub_package, clock_in, clock_out, hours, flag}
  before jsonb,
  after jsonb,
  reason text,
  -- A deleted record with everything that belonged to it, to bring it back.
  kept jsonb,
  undone_at timestamptz,
  check ((kind = 'Deleted') = (kept is not null))
);
create index attendance_changes_day_idx on public.attendance_changes (day desc, at desc);
create index attendance_changes_old_day_idx on public.attendance_changes (old_day) where old_day is not null;
create index attendance_changes_worker_idx on public.attendance_changes (worker_id, day);
create index attendance_changes_log_idx on public.attendance_changes (log_id);

create function public.clocked(l public.attendance_logs) returns jsonb
language sql stable security definer set search_path = '' as $$
  select jsonb_build_object(
    'day', l.attendance_date, 'shift', l.shift,
    'package', (select name from public.packages where id = l.package_id),
    'sub_package', (select name from public.sub_packages where id = l.sub_package_id),
    'clock_in', l.clock_in_at, 'clock_out', l.clock_out_at, 'hours', l.total_hours, 'flag', l.flag_reason)
$$;

-- ------------------------------------------------------------ keeping the trail

-- Written by the database in the same step, whichever way an admin changes a clocking.
-- Workers and the app itself have no auth.uid(), so their clockings are not in here.
create function public.keep_attendance_change() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_old public.attendance_logs%rowtype;
  v_new public.attendance_logs%rowtype;
  v_now public.attendance_logs%rowtype;
  q public.attendance_corrections%rowtype;
begin
  if auth.uid() is null or current_setting('site_pulse.deleting_worker', true) = 'on' then return null; end if;
  if tg_op <> 'INSERT' then v_old := old; end if;
  if tg_op <> 'DELETE' then v_new := new; end if;
  if tg_op = 'DELETE' then v_now := old; else v_now := new; end if;
  -- While a request is being approved, or an admin corrects the times, it is still pending.
  select * into q from public.attendance_corrections c
  where c.worker_id = v_now.worker_id and c.status = 'Pending' and c.attendance_date = v_now.attendance_date
    and (c.log_id = v_now.id or (tg_op = 'INSERT' and c.log_id is null));
  insert into public.attendance_changes (admin_id, admin_name, kind, asked, worker_id, log_id, day, old_day, before, after, reason, kept)
  values (
    auth.uid(), public.log_name(auth.uid()),
    case tg_op when 'INSERT' then case when current_setting('site_pulse.attendance_back', true) = 'on' then 'Brought back' else 'Added' end
      when 'DELETE' then 'Deleted' else 'Changed' end,
    coalesce(not q.by_admin, false), v_now.worker_id, v_now.id, v_now.attendance_date,
    case when tg_op = 'UPDATE' and v_old.attendance_date <> v_new.attendance_date then v_old.attendance_date end,
    case when tg_op <> 'INSERT' then public.clocked(v_old) end,
    case when tg_op <> 'DELETE' then public.clocked(v_new) end,
    coalesce(nullif(current_setting('site_pulse.attendance_reason', true), ''), q.reason),
    case when tg_op = 'DELETE' then
      coalesce(nullif(current_setting('site_pulse.attendance_kept', true), '')::jsonb, '{}') || jsonb_build_object('log', to_jsonb(v_old)) end
  );
  return null;
end $$;
create trigger keep_attendance_change_insert after insert on public.attendance_logs
  for each row execute function public.keep_attendance_change();
create trigger keep_attendance_change_delete after delete on public.attendance_logs
  for each row execute function public.keep_attendance_change();
create trigger keep_attendance_change_update after update on public.attendance_logs
  for each row when (
    (old.attendance_date, old.shift, old.package_id, old.sub_package_id, old.clock_in_at, old.clock_out_at)
      is distinct from (new.attendance_date, new.shift, new.package_id, new.sub_package_id, new.clock_in_at, new.clock_out_at)
  ) execute function public.keep_attendance_change();

-- What admins approved and corrected before this.
insert into public.attendance_changes (at, admin_id, admin_name, kind, asked, worker_id, log_id, day, before, after, reason)
select coalesce(c.decided_at, c.created_at), c.decided_by, coalesce(c.decided_by_name, 'Admin'), case when c.adds_day then 'Added' else 'Changed' end,
  not c.by_admin, c.worker_id, c.log_id, c.attendance_date,
  case when not c.adds_day then x.place || jsonb_build_object('clock_in', c.original_in_at, 'clock_out', c.original_out_at, 'flag', c.original_flag_reason,
    'hours', round((extract(epoch from c.original_out_at - c.original_in_at) / 3600)::numeric, 2)) end,
  x.place || jsonb_build_object('clock_in', c.final_in_at, 'clock_out', c.final_out_at, 'flag', null,
    'hours', round((extract(epoch from c.final_out_at - c.final_in_at) / 3600)::numeric, 2)),
  c.reason
from public.attendance_corrections c
join public.packages p on p.id = c.package_id
join public.sub_packages s on s.id = c.sub_package_id
cross join lateral (select jsonb_build_object('day', c.attendance_date, 'shift', c.shift, 'package', p.name, 'sub_package', s.name) as place) x
where c.status = 'Approved' and c.log_id is not null;

-- ------------------------------------------------------------------- changing

-- Checks the reason, and that no request of the worker is waiting.
create function public.start_attendance_change(p_reason text, p_log uuid) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  if coalesce(btrim(p_reason), '') = '' or length(btrim(p_reason)) > 300 then
    raise exception 'Say why in at most 300 letters, so that the worker knows.';
  end if;
  if exists (select 1 from public.attendance_corrections where log_id = p_log and status = 'Pending') then
    raise exception 'The worker has asked to correct this record. Decide that request first.';
  end if;
  perform set_config('site_pulse.attendance_reason', btrim(p_reason), true);
end $$;

create function public.log_attendance(p_action text, p_worker uuid, p_day date, p_reason text, p_before jsonb, p_after jsonb) returns void
language sql security definer set search_path = '' as $$
  select public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, p_action, jsonb_build_array(jsonb_build_object(
    'worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'days', jsonb_build_array(p_day), 'reason', btrim(p_reason),
    'changes', public.log_diff(p_before, p_after, array['day', 'shift', 'package', 'sub_package', 'clock_in', 'clock_out']))), null)
  from public.workers w where w.id = p_worker
$$;

-- Adds a record (p_log is empty) or changes one. p_out is empty while the worker is still at work, or when nobody knows the finish.
-- p_seen_in and p_seen_out are what the admin saw, so that nobody writes over a clocking that came in meanwhile.
create function public.save_attendance(
  p_log uuid, p_worker uuid, p_day date, p_shift text, p_package uuid, p_sub_package uuid,
  p_in timestamptz, p_out timestamptz, p_reason text, p_seen_in timestamptz default null, p_seen_out timestamptz default null
) returns uuid
language plpgsql security definer set search_path = '' as $$
declare
  l public.attendance_logs%rowtype;
  n public.attendance_logs%rowtype;
  w public.workers%rowtype;
  p public.packages%rowtype;
  v_local timestamp := p_in at time zone 'Asia/Singapore';
  v_moved boolean;
  v_flags text[];
  v_distance double precision;
  v_side text;
begin
  perform public.start_attendance_change(p_reason, p_log);
  if p_log is not null then
    select * into l from public.attendance_logs where id = p_log for update;
    if not found then
      raise exception 'This record no longer exists. Refresh the page.';
    end if;
    if l.clock_in_at is distinct from p_seen_in or l.clock_out_at is distinct from p_seen_out then
      raise exception 'This record has changed since you opened it. Refresh the page.';
    end if;
    if l.clock_out_at is not null and p_out is null then
      raise exception 'Enter the finish.';
    end if;
  end if;
  select * into w from public.workers where id = coalesce(l.worker_id, p_worker);
  if not found or not (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false)) then
    raise exception 'This worker is not in your list any more. Refresh the page.';
  end if;
  if p_day is null or p_shift is null or p_in is null then
    raise exception 'Enter the day, the shift and the start.';
  end if;
  v_moved := l.id is null or (l.package_id, l.sub_package_id) is distinct from (p_package, p_sub_package);
  if v_moved and not exists (
    select 1 from public.sub_packages s join public.packages k on k.id = s.package_id
    where s.id = p_sub_package and k.id = p_package and s.is_active and k.is_active
  ) then
    raise exception 'The package or area is switched off or not in the list any more. Refresh the page.';
  end if;
  select * into p from public.packages where id = p_package;

  perform public.open_timecard(w.id, p_day);
  if l.attendance_date is distinct from p_day and l.id is not null then
    perform public.open_timecard(w.id, l.attendance_date);
  end if;

  if p_out is not null then
    perform public.check_correction_times(w.id, l.id, p_day, p_shift, p_in, p_out);
  else
    if p_in > now() then
      raise exception 'The start is in the future.';
    end if;
    if v_local::date <> p_day and not (p_shift = 'Night' and v_local::date = p_day + 1 and extract(hour from v_local) < 6) then
      raise exception 'The in time is not on this day.';
    end if;
    -- After 16 hours the app counts a clock-out as missed.
    if not coalesce(l.missed_clock_out, false) and p_in <= now() - interval '16 hours' then
      raise exception 'This started more than 16 hours ago, so enter the finish too.';
    end if;
    if exists (
      select 1 from public.attendance_logs x
      where x.worker_id = w.id and x.id is distinct from l.id
        and x.clock_in_at < case when coalesce(l.missed_clock_out, false) then p_in + interval '1 minute' else 'infinity' end
        and coalesce(x.clock_out_at, case when x.missed_clock_out then x.clock_in_at + interval '1 minute' else 'infinity' end) > p_in
    ) then
      raise exception 'These times overlap another record.';
    end if;
  end if;

  if l.id is null then
    insert into public.attendance_logs (
      worker_id, trade, attendance_date, shift, package_id, sub_package_id, package_unassigned, clock_in_at, clock_out_at, status, corrected_at
    ) values (
      w.id, w.trade, p_day, p_shift, p_package, p_sub_package, cardinality(w.packages) > 0 and p.code <> all (w.packages), p_in, p_out,
      case when p_out is null then 'Clocked In' else 'Completed' end, now()
    ) returning * into n;
    perform public.log_attendance('attendance.added', w.id, p_day, p_reason, '{}', public.clocked(n));
    return n.id;
  end if;

  n := l;
  n.attendance_date := p_day; n.shift := p_shift; n.package_id := p_package; n.sub_package_id := p_sub_package;
  n.clock_in_at := p_in; n.clock_out_at := p_out;
  if public.clocked(n) = public.clocked(l) then
    raise exception 'Nothing was changed.';
  end if;
  v_flags := coalesce(string_to_array(l.flag_reason, '; '), '{}');
  if p_out is not null then
    n.missed_clock_out := false;
    v_flags := array(select f from unnest(v_flags) with ordinality u (f, i) where f not like '%Missed Clock Out' order by i);
  end if;
  if l.package_id <> p_package then
    n.package_unassigned := cardinality(w.packages) > 0 and p.code <> all (w.packages);
    -- The phone was where it was, but the circle is another one now. The same rule as checkGeofence in the app.
    foreach v_side in array array['In', 'Out'] loop
      continue when case v_side when 'In' then l.clock_in_lat else l.clock_out_lat end is null;
      v_flags := array(
        select x.f from (
          select i, case when f like 'Clock ' || v_side || ': %' then nullif(
            'Clock ' || v_side || ': ' || (select string_agg(part, ', ' order by j) from unnest(string_to_array(split_part(f, ': ', 2), ', ')) with ordinality r (part, j)
              where part not in ('Outside Geofence', 'Location Uncertain')), null) else f end as f
          from unnest(v_flags) with ordinality u (f, i)
        ) x where x.f is not null order by x.i);
      if p.site_lat is null or p.site_lng is null then
        v_distance := null;
      else
        v_distance := (
          select 2 * 6371000 * asin(least(1, sqrt(power(sin(radians(p.site_lat - g.lat) / 2), 2)
            + cos(radians(g.lat)) * cos(radians(p.site_lat)) * power(sin(radians(p.site_lng - g.lng) / 2), 2))))
          from (select case v_side when 'In' then l.clock_in_lat else l.clock_out_lat end as lat, case v_side when 'In' then l.clock_in_lng else l.clock_out_lng end as lng) g);
      end if;
      declare
        v_accuracy double precision := coalesce(case v_side when 'In' then l.clock_in_accuracy_m else l.clock_out_accuracy_m end, 0);
        v_radius double precision := p.geofence_radius_m;
        v_unsure boolean := v_distance is not null and case when v_distance > v_radius then v_distance - v_accuracy <= v_radius else v_accuracy > v_radius end;
        v_within boolean := v_distance is null or v_distance <= v_radius or v_unsure;
      begin
        if v_side = 'In' then
          n.clock_in_distance_m := round(v_distance::numeric, 1); n.clock_in_within_fence := v_within; n.clock_in_location_uncertain := v_unsure;
        else
          n.clock_out_distance_m := round(v_distance::numeric, 1); n.clock_out_within_fence := v_within; n.clock_out_location_uncertain := v_unsure;
        end if;
        if v_unsure or not v_within then
          v_flags := v_flags || ('Clock ' || v_side || ': ' || case when v_unsure then 'Location Uncertain' else 'Outside Geofence' end);
        end if;
      end;
    end loop;
  end if;
  n.flag_reason := nullif(array_to_string(v_flags, '; '), '');
  n.status := case when n.flag_reason is not null then 'Flagged' when p_out is null then 'Clocked In' else 'Completed' end;

  update public.attendance_logs set
    attendance_date = n.attendance_date, shift = n.shift, package_id = n.package_id, sub_package_id = n.sub_package_id, package_unassigned = n.package_unassigned,
    clock_in_at = n.clock_in_at, clock_out_at = n.clock_out_at, missed_clock_out = n.missed_clock_out, flag_reason = n.flag_reason, status = n.status,
    clock_in_distance_m = n.clock_in_distance_m, clock_in_within_fence = n.clock_in_within_fence, clock_in_location_uncertain = n.clock_in_location_uncertain,
    clock_out_distance_m = n.clock_out_distance_m, clock_out_within_fence = n.clock_out_within_fence, clock_out_location_uncertain = n.clock_out_location_uncertain,
    corrected_at = now()
  where id = l.id returning * into n;
  perform public.log_attendance('attendance.edited', w.id, p_day, p_reason, public.clocked(l), public.clocked(n));
  return n.id;
end $$;

-- The record leaves every list, hour and report, and is kept here with its photos, place and phone.
create function public.delete_attendance(p_log uuid, p_reason text, p_seen_in timestamptz, p_seen_out timestamptz) returns void
language plpgsql security definer set search_path = '' as $$
declare
  l public.attendance_logs%rowtype;
begin
  perform public.start_attendance_change(p_reason, p_log);
  select * into l from public.attendance_logs where id = p_log for update;
  if not found then
    raise exception 'This record no longer exists. Refresh the page.';
  end if;
  if l.clock_in_at is distinct from p_seen_in or l.clock_out_at is distinct from p_seen_out then
    raise exception 'This record has changed since you opened it. Refresh the page.';
  end if;
  perform public.open_timecard(l.worker_id, l.attendance_date);
  -- Phone details are kept for 12 months only, here too.
  update public.attendance_changes set kept = kept - 'devices' where kept ? 'devices' and at < now() - interval '12 months';
  perform set_config('site_pulse.attendance_kept', jsonb_build_object(
    'devices', coalesce((select jsonb_agg(to_jsonb(d)) from public.clock_devices d where d.log_id = p_log), '[]'),
    'late', (select to_jsonb(d) from public.late_decisions d where d.log_id = p_log),
    'corrections', coalesce((select jsonb_agg(to_jsonb(c)) from public.attendance_corrections c where c.log_id = p_log), '[]')
  )::text, true);
  delete from public.attendance_logs where id = p_log;
  perform public.log_attendance('attendance.deleted', l.worker_id, l.attendance_date, p_reason, public.clocked(l), '{}');
end $$;

create function public.bring_back_attendance(p_change uuid, p_reason text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  c public.attendance_changes%rowtype;
  l public.attendance_logs%rowtype;
begin
  perform public.start_attendance_change(p_reason, null);
  select * into c from public.attendance_changes where id = p_change and kind = 'Deleted' and undone_at is null for update;
  if not found then
    raise exception 'This record is back already. Refresh the page.';
  end if;
  l := jsonb_populate_record(null::public.attendance_logs, c.kept -> 'log');
  perform public.open_timecard(l.worker_id, l.attendance_date);
  if not exists (select 1 from public.sub_packages where id = l.sub_package_id and package_id = l.package_id) then
    raise exception 'The package or area of this record was deleted. Add the record again instead.';
  end if;
  if exists (
    select 1 from public.attendance_logs x
    where x.worker_id = l.worker_id
      and x.clock_in_at < coalesce(l.clock_out_at, case when l.missed_clock_out then l.clock_in_at + interval '1 minute' else 'infinity' end)
      and coalesce(x.clock_out_at, case when x.missed_clock_out then x.clock_in_at + interval '1 minute' else 'infinity' end) > l.clock_in_at
  ) then
    raise exception 'These times overlap another record.';
  end if;
  -- A trade may have a new name by now.
  if not exists (select 1 from public.trades where name = l.trade) then l.trade := (select trade from public.workers where id = l.worker_id); end if;
  if not exists (select 1 from public.trades where name = l.role) then l.role := null; end if;
  l.corrected_at := now();
  perform set_config('site_pulse.attendance_back', 'on', true);
  insert into public.attendance_logs select l.*;
  perform set_config('site_pulse.attendance_back', '', true);
  insert into public.clock_devices select d.* from jsonb_populate_recordset(null::public.clock_devices, coalesce(c.kept -> 'devices', '[]')) d;
  update public.clock_devices x set is_new = d.is_new from jsonb_populate_recordset(null::public.clock_devices, coalesce(c.kept -> 'devices', '[]')) d
  where x.log_id = d.log_id and x.side = d.side;
  update public.attendance_changes set undone_at = now() where id = p_change;
  perform public.log_attendance('attendance.brought_back', l.worker_id, l.attendance_date, p_reason, '{}', public.clocked(l));
end $$;

-- The same view, with the latest change at the end.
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
  ) as correction,
  w.named_employer,
  w.payout_company,
  (
    select jsonb_build_object('kind', x.kind, 'asked', x.asked, 'admin_name', x.admin_name, 'at', x.at, 'reason', x.reason, 'before', x.before)
    from public.attendance_changes x
    where x.log_id = l.id
    order by x.at desc limit 1
  ) as last_change
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id
left join public.clock_devices di on di.log_id = l.id and di.side = 'in'
left join public.clock_devices dout on dout.log_id = l.id and dout.side = 'out';
revoke all on public.attendance_report from anon, authenticated;
grant all on public.attendance_report to service_role;
grant select on public.attendance_report to authenticated;

-- ------------------------------------------------------------------------ access

alter table public.attendance_changes enable row level security;
create policy "admins read attendance changes" on public.attendance_changes for select to authenticated using ((select public.is_admin()));
create policy "own companies only" on public.attendance_changes as restrictive for all to authenticated
  using ((select public.sees_all_companies()) or worker_id in (select id from public.workers))
  with check ((select public.sees_all_companies()) or worker_id in (select id from public.workers));

create view public.attendance_changes_report with (security_invoker = true) as
select c.id, c.at, c.admin_id, c.admin_name, c.kind, c.asked, c.worker_id, c.log_id, c.day, c.old_day, c.before, c.after, c.reason, c.undone_at,
  c.kept -> 'log' ->> 'clock_in_photo_url' as photo_in, c.kept -> 'log' ->> 'clock_out_photo_url' as photo_out,
  w.worker_code, w.full_name as worker_name, w.trade, w.named_employer, w.payout_company
from public.attendance_changes c join public.workers w on w.id = c.worker_id;

revoke all on public.attendance_changes, public.attendance_changes_report from anon, authenticated, service_role;
grant select on public.attendance_changes, public.attendance_changes_report to authenticated, service_role;

revoke all on function public.clocked(public.attendance_logs), public.keep_attendance_change(), public.start_attendance_change(text, uuid),
  public.log_attendance(text, uuid, date, text, jsonb, jsonb),
  public.save_attendance(uuid, uuid, date, text, uuid, uuid, timestamptz, timestamptz, text, timestamptz, timestamptz),
  public.delete_attendance(uuid, text, timestamptz, timestamptz), public.bring_back_attendance(uuid, text)
  from public, anon, authenticated, service_role;
grant execute on function public.save_attendance(uuid, uuid, date, text, uuid, uuid, timestamptz, timestamptz, text, timestamptz, timestamptz),
  public.delete_attendance(uuid, text, timestamptz, timestamptz), public.bring_back_attendance(uuid, text) to authenticated;
