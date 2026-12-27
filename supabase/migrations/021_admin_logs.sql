-- Logs: what admins changed, when, and from what to what. The database writes them by itself in
-- the same step as the change, so a change cannot be saved without its entry.
-- Only Super Admins read them, for 24 months, and nobody can change or delete one through the app.

create table public.admin_logs (
  id bigint generated always as identity primary key,
  at timestamptz not null default now(),
  -- No link to profiles on purpose: an admin who was removed keeps their entries.
  admin_id uuid,
  admin_name text not null,
  -- Done by the app itself, such as a missed clock-out.
  automatic boolean not null default false,
  -- What was done, such as "worker.edited". The app has the words for it.
  action text not null check (action ~ '^[a-z_]+\.[a-z_]+$'),
  -- One for each worker or thing: {act, worker_id, code, who, about, days, until, month, changes, reason}
  items jsonb not null default '[]' check (jsonb_typeof(items) = 'array'),
  -- Everyone in items, to search in.
  people text not null default '',
  times int not null default 1,
  -- Entries with the same key are one entry: a button for many workers, or an imported file.
  group_key text unique
);
create index admin_logs_at_idx on public.admin_logs (at);
create index admin_logs_admin_idx on public.admin_logs (admin_id, id desc);

alter table public.admin_logs enable row level security;
create policy "super admins read logs" on public.admin_logs for select to authenticated
  using ((select public.is_super_admin()) and at > now() - interval '24 months');
revoke all on public.admin_logs from anon, authenticated, service_role;
grant select on public.admin_logs to authenticated;

-- ------------------------------------------------------------------- writing

create function public.write_admin_log(
  p_admin uuid, p_name text, p_automatic boolean, p_action text, p_items jsonb, p_key text
) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_people text := coalesce((
    select string_agg(distinct concat_ws(' ', i ->> 'code', i ->> 'who'), ' | ') from jsonb_array_elements(p_items) i
    where i ->> 'who' is not null
  ), '');
begin
  delete from public.admin_logs where at < now() - interval '24 months';
  insert into public.admin_logs (admin_id, admin_name, automatic, action, items, people, group_key)
  values (p_admin, p_name, p_automatic, p_action, p_items, v_people, p_key)
  on conflict (group_key) do update
  set items = admin_logs.items || excluded.items,
      people = concat_ws(' | ', nullif(admin_logs.people, ''), nullif(excluded.people, ''));
end $$;

create function public.log_name(p_admin uuid) returns text
language sql stable security definer set search_path = '' as $$
  select coalesce((select nullif(btrim(full_name), '') from public.profiles where id = p_admin), 'Admin')
$$;

-- The fields that differ, as [{field, from, to}]. Hidden ones only say that they changed.
create function public.log_diff(p_old jsonb, p_new jsonb, p_fields text[], p_hidden text[] default '{}') returns jsonb
language plpgsql immutable set search_path = '' as $$
declare
  result jsonb := '[]';
  f text;
  a jsonb;
  b jsonb;
begin
  foreach f in array p_fields || p_hidden loop
    a := p_old -> f;
    b := p_new -> f;
    -- The order in a list means nothing.
    if jsonb_typeof(a) = 'array' then a := (select jsonb_agg(x order by x) from jsonb_array_elements(a) x); end if;
    if jsonb_typeof(b) = 'array' then b := (select jsonb_agg(x order by x) from jsonb_array_elements(b) x); end if;
    if a in ('null', '""', '{}') then a := null; end if;
    if b in ('null', '""', '{}') then b := null; end if;
    if a is distinct from b then
      if f = any (p_hidden) then
        result := result || jsonb_build_object('field', f, 'hidden', true);
      else
        if jsonb_typeof(a) = 'string' then a := to_jsonb(left(a #>> '{}', 300)); end if;
        if jsonb_typeof(b) = 'string' then b := to_jsonb(left(b #>> '{}', 300)); end if;
        result := result || jsonb_build_object('field', f, 'from', a, 'to', b);
      end if;
    end if;
  end loop;
  return result;
end $$;

-- What one changed row means: {action, worker_id, about, days, until, month, changes, reason}, or null
-- when it is nothing for the log.
create function public.log_item(p_table text, p_op text, o jsonb, n jsonb) returns jsonb
language plpgsql stable security definer set search_path = '' as $$
declare
  r jsonb := coalesce(n, o);
  v_kind text;
  v_verb text;
  v_about text;
  v_changes jsonb := '[]';
  v_before jsonb;
  v_removed jsonb;
  v_item jsonb;
begin
  case p_table
  when 'workers' then
    if p_op = 'UPDATE' then
      select o || jsonb_build_object('sub_packages', (select jsonb_agg(s.name) from public.sub_packages s where o -> 'sub_packages' ? s.id::text)),
             n || jsonb_build_object('sub_packages', (select jsonb_agg(s.name) from public.sub_packages s where n -> 'sub_packages' ? s.id::text))
      into o, n;
      if o ->> 'face_reference_url' is not null and n ->> 'face_reference_url' is null then
        return jsonb_build_object('action', 'worker.face_reset', 'worker_id', r -> 'id');
      end if;
      v_changes := public.log_diff(o, n,
        array['full_name', 'trade', 'designation', 'named_employer', 'payout_company', 'nationality', 'sites', 'packages',
              'sub_packages', 'permits', 'permit_expiry', 'wp_expires_on', 'is_active'],
        array['fin', 'wp_no', 'passport_no', 'date_of_birth', 'pass_hash']);
    end if;
    v_kind := 'worker';
    v_item := jsonb_build_object('worker_id', r -> 'id');

  when 'trades', 'sites', 'permits', 'ppe_items', 'ppe_sub_items', 'companies', 'packages', 'sub_packages' then
    v_kind := case p_table when 'trades' then 'trade' when 'sites' then 'site' when 'permits' then 'permit' when 'ppe_items' then 'ppe_type'
      when 'ppe_sub_items' then 'ppe_sub_type' when 'companies' then 'company' when 'packages' then 'package' else 'sub_package' end;
    v_about := case p_table
      when 'packages' then concat_ws(' ', r ->> 'code', r ->> 'name')
      when 'sub_packages' then concat_ws(' ', r ->> 'code', r ->> 'name')
        || coalesce((select ' in ' || p.name from public.packages p where p.id::text = r ->> 'package_id'), '')
      when 'ppe_sub_items' then (r ->> 'name') || coalesce((select ' in ' || p.name from public.ppe_items p where p.id::text = r ->> 'ppe_item_id'), '')
      else r ->> 'name' end;
    if p_op = 'UPDATE' then
      v_changes := public.log_diff(o, n, array['code', 'name', 'site', 'site_lat', 'site_lng', 'geofence_radius_m', 'is_active'], array['logo']);
    end if;
    v_item := jsonb_build_object('about', v_about);

  when 'notices' then
    v_kind := 'notice';
    v_item := jsonb_build_object('about', left(r ->> 'body', 120));
    if p_op = 'UPDATE' then
      if o ->> 'ended_at' is null and n ->> 'ended_at' is not null then
        return v_item || jsonb_build_object('action', 'notice.ended');
      end if;
      select o || jsonb_build_object('package', (select p.name from public.packages p where p.id::text = o ->> 'package_id')),
             n || jsonb_build_object('package', (select p.name from public.packages p where p.id::text = n ->> 'package_id'))
      into o, n;
      v_changes := public.log_diff(o, n, array['body', 'body_bn', 'body_ta', 'body_zh', 'site', 'package', 'ends_on'], array['photos']);
    end if;

  when 'public_holidays' then
    v_kind := 'holiday';
    v_item := jsonb_build_object('about', r ->> 'name', 'days', jsonb_build_array(r -> 'day'));

  when 'certificates' then
    v_kind := 'certificate';
    v_item := jsonb_build_object('worker_id', r -> 'worker_id', 'about', (select p.name from public.permits p where p.id::text = r ->> 'permit_id'));
    v_changes := case when p_op <> 'DELETE' then public.log_diff(coalesce(o, '{"no_expiry": false}'), n, array['expires_on', 'no_expiry'],
      case when p_op = 'UPDATE' then array['files'] else '{}'::text[] end) else '[]' end;
    if p_op = 'UPDATE' and o ->> 'status' <> n ->> 'status' then
      v_verb := lower(n ->> 'status');
      v_item := v_item || jsonb_build_object('reason', n -> 'decision_note');
    elsif p_op = 'UPDATE' and o ->> 'ended_at' is null and n ->> 'ended_at' is not null then
      v_verb := 'ended';
    end if;

  when 'ppe_issues' then
    v_kind := 'ppe';
    select o || jsonb_build_object('item', (select i.name || coalesce(', ' || (select s.name from public.ppe_sub_items s where s.id::text = o ->> 'ppe_sub_item_id'), '')
             from public.ppe_items i where i.id::text = o ->> 'ppe_item_id')),
           n || jsonb_build_object('item', (select i.name || coalesce(', ' || (select s.name from public.ppe_sub_items s where s.id::text = n ->> 'ppe_sub_item_id'), '')
             from public.ppe_items i where i.id::text = n ->> 'ppe_item_id'))
    into o, n;
    v_item := jsonb_build_object('worker_id', r -> 'worker_id', 'about', coalesce(n, o) -> 'item');
    if p_op = 'UPDATE' then
      v_changes := public.log_diff(o, n, array['item', 'issued_on'], array['photos']);
      if o ->> 'status' <> n ->> 'status' then
        v_verb := case n ->> 'status' when 'Returned' then 'returned' when 'In use' then 'in_use' else 'edited' end;
      end if;
    end if;

  when 'face_changes' then
    if o ->> 'status' = n ->> 'status' then return null; end if;
    return jsonb_build_object('action', 'face.' || lower(n ->> 'status'), 'worker_id', n -> 'worker_id', 'reason', n -> 'decision_note');

  when 'leave_requests' then
    v_item := jsonb_build_object('worker_id', n -> 'worker_id', 'about', n -> 'kind', 'days', jsonb_build_array(n -> 'from_date'), 'until', n -> 'to_date');
    if o ->> 'photo_deleted_at' is null and n ->> 'photo_deleted_at' is not null then
      return v_item || jsonb_build_object('action', 'leave.photo_deleted', 'automatic', true);
    end if;
    if o ->> 'status' = n ->> 'status' then return null; end if;
    return v_item || jsonb_build_object('action', 'leave.' || lower(n ->> 'status'), 'reason', n -> 'decision_note');

  when 'detail_reports' then
    -- Not what the worker wrote: that may hold a number that the log must not keep.
    if o ->> 'resolved_at' is not null or n ->> 'resolved_at' is null then return null; end if;
    return jsonb_build_object('action', 'detail_report.answered', 'worker_id', n -> 'worker_id', 'reason', n -> 'reply');

  when 'device_alerts' then
    if o ->> 'seen_at' is not null or n ->> 'seen_at' is null then return null; end if;
    return jsonb_build_object('action', 'phone.seen', 'worker_id', n -> 'worker_id', 'about', n -> 'label');

  when 'attendance_logs' then
    v_item := jsonb_build_object('worker_id', n -> 'worker_id', 'days', jsonb_build_array(n -> 'attendance_date'));
    if not (o ->> 'missed_clock_out')::boolean and (n ->> 'missed_clock_out')::boolean then
      return v_item || jsonb_build_object('action', 'attendance.missed_clock_out', 'automatic', true);
    elsif (o ->> 'clock_in_location_seen_at' is null and n ->> 'clock_in_location_seen_at' is not null)
      or (o ->> 'clock_out_location_seen_at' is null and n ->> 'clock_out_location_seen_at' is not null) then
      return v_item || jsonb_build_object('action', 'location.seen');
    end if;
    return null;

  when 'late_decisions' then
    return (
      select jsonb_build_object('action', case when (n ->> 'accepted')::boolean then 'late.accepted' else 'late.not_accepted' end,
        'worker_id', l.worker_id, 'days', jsonb_build_array(l.attendance_date), 'reason', n -> 'reason')
      from public.attendance_logs l where l.id::text = n ->> 'log_id'
    );

  when 'attendance_corrections' then
    if o ->> 'status' = n ->> 'status' then return null; end if;
    return jsonb_build_object(
      'action', case when (n ->> 'by_admin')::boolean then 'times.corrected' else 'correction.' || lower(n ->> 'status') end,
      'worker_id', n -> 'worker_id', 'days', jsonb_build_array(n -> 'attendance_date'), 'reason', n -> 'decision_note',
      'changes', case when n ->> 'status' = 'Approved' then public.log_diff(
        jsonb_build_object('clock_in', n -> 'original_in_at', 'clock_out', n -> 'original_out_at'),
        jsonb_build_object('clock_in', n -> 'final_in_at', 'clock_out', n -> 'final_out_at'), array['clock_in', 'clock_out']) end);

  when 'timecard_adjustments' then
    return jsonb_build_object('action', 'timecard.adjusted', 'worker_id', n -> 'worker_id', 'days', jsonb_build_array(n -> 'day'), 'reason', n -> 'reason',
      'changes', public.log_diff(
        jsonb_build_object('other', coalesce((select a.hours from public.timecard_adjustments a
          where a.worker_id::text = n ->> 'worker_id' and a.day = (n ->> 'day')::date and a.id::text <> n ->> 'id'
          order by a.created_at desc limit 1), 0)), jsonb_build_object('other', n -> 'hours'), array['other']));

  when 'timecard_signs' then
    -- A worker's own e-sign is not an admin's work.
    if n ->> 'on_behalf_name' is null then return null; end if;
    return jsonb_build_object('action', 'timecard.signed_for', 'worker_id', n -> 'worker_id', 'days', jsonb_build_array(n -> 'day'), 'reason', n -> 'reason');

  when 'timecard_reviews' then
    if p_op = 'UPDATE' and (o ->> 'undone_at' is not null or n ->> 'undone_at' is null) then return null; end if;
    return jsonb_build_object('action', case p_op when 'INSERT' then 'timecard.reviewed' else 'timecard.review_undone' end,
      'worker_id', n -> 'worker_id', 'days', jsonb_build_array(n -> 'day'));

  when 'timecard_approvals' then
    v_item := jsonb_build_object('worker_id', n -> 'worker_id', 'month', n -> 'month');
    if p_op = 'INSERT' then return v_item || jsonb_build_object('action', 'timecard.approved'); end if;
    if o ->> 'reopened_at' is not null or n ->> 'reopened_at' is null then return null; end if;
    return v_item || jsonb_build_object('action', 'timecard.reopened', 'reason', n -> 'reopen_reason');

  when 'timecard_early_closings' then
    v_item := jsonb_build_object('worker_id', n -> 'worker_id', 'month', n -> 'month', 'days', jsonb_build_array(n -> 'last_day'));
    if p_op = 'INSERT' then
      return v_item || jsonb_build_object('action', 'timecard.closed_early', 'reason', concat_ws(': ', n ->> 'kind', n ->> 'note'));
    end if;
    if o ->> 'cancelled_at' is not null or n ->> 'cancelled_at' is null then return null; end if;
    return v_item || jsonb_build_object('action', 'timecard.early_cancelled');

  when 'package_times', 'meal_breaks' then
    -- Setting new times first deletes the ones from that day on. These wait in replaced_times until the new ones are in.
    if p_op = 'DELETE' then return null; end if;
    v_removed := coalesce(nullif(current_setting('site_pulse.replaced_times', true), ''), '[]')::jsonb;
    if p_op = 'UPDATE' then
      v_before := o;
    else
      select x into v_before from (
        select to_jsonb(t) x from public.package_times t where p_table = 'package_times' and t.package_id::text = n ->> 'package_id'
        union all select to_jsonb(m) from public.meal_breaks m where p_table = 'meal_breaks'
      ) kept
      where (x ->> 'from_date')::date < (n ->> 'from_date')::date
      order by x ->> 'from_date' desc limit 1;
      -- One for the same day was in force until now.
      v_before := coalesce((select x from jsonb_array_elements(v_removed) x where x -> 'from_date' = n -> 'from_date'), v_before);
    end if;
    v_changes := public.log_diff(
      v_before || jsonb_build_object('later_rules', (select jsonb_agg(x -> 'from_date') from jsonb_array_elements(v_removed) x where x ->> 'from_date' > n ->> 'from_date')),
      n, array['day_start', 'day_end', 'night_start', 'night_end', 'break_hours', 'meal_over', 'later_rules']);
    if v_changes = '[]' then return null; end if;
    return jsonb_build_object('action', case p_table when 'package_times' then 'package.hours' else 'meal_break.changed' end,
      'about', (select concat_ws(' ', p.code, p.name) from public.packages p where p.id::text = n ->> 'package_id'),
      'days', jsonb_build_array(n -> 'from_date'), 'changes', v_changes);

  else
    return null;
  end case;

  if v_verb is null then
    if p_op = 'UPDATE' and v_changes = '[]' then return null; end if;
    v_verb := case
      when p_op = 'INSERT' then 'added'
      when p_op = 'DELETE' then 'deleted'
      when jsonb_array_length(v_changes) = 1 and v_changes -> 0 ->> 'field' = 'is_active' then
        case when (n ->> 'is_active')::boolean then 'on' else 'off' end
      else 'edited' end;
    if v_verb in ('on', 'off') then v_changes := '[]'; end if;
  end if;
  return v_item || jsonb_build_object('action', v_kind || '.' || v_verb, 'changes', v_changes);
end $$;

-- After each statement on a table that admins change. p_pairs holds [old, new] of each row.
create function public.log_rows(p_table text, p_op text, p_pairs jsonb, p_nested boolean) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := auth.uid();
  v_name text;
  -- The app gives one key to all the requests of one button.
  v_group text := left(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-log-group', 100);
  v_import boolean := coalesce(v_group like 'import:%', false);
  e record;
begin
  if v_admin is not null then v_name := public.log_name(v_admin); end if;
  for e in
    with found as (
      select public.log_item(p_table, p_op, nullif(p -> 0, 'null'), nullif(p -> 1, 'null')) as i from jsonb_array_elements(p_pairs) p
    ), marked as (
      select i, p_nested or coalesce((i ->> 'automatic')::boolean, false) as automatic, i ->> 'action' as act from found where i is not null
    ), merged as (
      -- The days of one worker are one line.
      select automatic, act, i ->> 'worker_id' as worker_id,
        i - 'days' - 'action' - 'automatic' as rest, jsonb_agg(d order by d) filter (where d is not null) as days
      from marked left join lateral jsonb_array_elements(i -> 'days') d on true
      group by 1, 2, 3, 4
    )
    select m.automatic, case when v_import and not m.automatic then 'worker.imported' else m.act end as action,
      jsonb_agg(jsonb_strip_nulls(m.rest || jsonb_build_object(
        'act', case when v_import then m.act end, 'days', m.days, 'code', w.worker_code, 'who', w.full_name,
        'changes', nullif(m.rest -> 'changes', '[]')
      )) || case when m.rest -> 'changes' <> '[]' then jsonb_build_object('changes', m.rest -> 'changes') else '{}' end
        order by w.worker_code) as items
    from merged m left join public.workers w on w.id::text = m.worker_id
    group by 1, 2
  loop
    -- Without an admin it was a worker, or the app itself.
    continue when not e.automatic and v_admin is null;
    perform public.write_admin_log(
      case when not e.automatic then v_admin end, case when e.automatic then 'Site Pulse' else v_name end, e.automatic, e.action, e.items,
      concat_ws(' ', e.action, case when e.automatic then 'auto' else v_admin::text end,
        coalesce(case when not e.automatic then v_group end, pg_current_xact_id()::text || '@' || extract(epoch from now())))
    );
  end loop;
end $$;

create function public.log_statement() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_nested boolean := pg_trigger_depth() > 1;
  v_pairs jsonb;
begin
  -- What a change sets off by itself belongs to that change. Only an early closing that ends is news.
  if v_nested and tg_table_name not in ('timecard_approvals', 'timecard_early_closings') then return null; end if;
  if auth.uid() is null and tg_table_name not in ('attendance_logs', 'leave_requests', 'timecard_approvals', 'timecard_early_closings') then
    return null;
  end if;
  -- A foreign key passes a new name on to the workers, and a deleted package takes its sub-packages along.
  if tg_table_name in ('workers', 'sub_packages', 'ppe_sub_items')
    and coalesce(current_setting('site_pulse.changed_list', true), '') not in ('', tg_table_name) then
    return null;
  end if;
  if tg_table_name in ('trades', 'companies', 'packages', 'sub_packages', 'ppe_items') then
    perform set_config('site_pulse.changed_list', tg_table_name, true);
  end if;
  if tg_op = 'INSERT' then
    select jsonb_agg(jsonb_build_array(null, to_jsonb(n))) into v_pairs from new_rows n;
  elsif tg_op = 'DELETE' then
    select jsonb_agg(jsonb_build_array(to_jsonb(o), null)) into v_pairs from old_rows o;
    if tg_table_name in ('package_times', 'meal_breaks') then
      perform set_config('site_pulse.replaced_times', coalesce((select jsonb_agg(to_jsonb(o)) from old_rows o), '[]')::text, true);
    end if;
  else
    -- log_id: a late decision. Otherwise the package and the day that times start.
    select jsonb_agg(jsonb_build_array(o.r, n.r)) into v_pairs
    from (select to_jsonb(x) as r from old_rows x) o
    join (select to_jsonb(x) as r from new_rows x) n
      on coalesce(o.r ->> 'id', o.r ->> 'log_id', concat_ws(' ', o.r ->> 'package_id', o.r ->> 'from_date'))
       = coalesce(n.r ->> 'id', n.r ->> 'log_id', concat_ws(' ', n.r ->> 'package_id', n.r ->> 'from_date'));
  end if;
  if v_pairs is not null then
    perform public.log_rows(tg_table_name, tg_op, v_pairs, v_nested);
  end if;
  return null;
end $$;

do $$
declare
  t text;
begin
  foreach t in array array[
    'workers', 'trades', 'sites', 'permits', 'ppe_items', 'ppe_sub_items', 'companies', 'packages', 'sub_packages', 'package_times',
    'notices', 'public_holidays', 'meal_breaks', 'certificates', 'ppe_issues', 'late_decisions', 'timecard_adjustments', 'timecard_signs',
    'timecard_reviews', 'timecard_approvals', 'timecard_early_closings'
  ] loop
    execute format('create trigger z_log_insert after insert on public.%I referencing new table as new_rows
      for each statement execute function public.log_statement()', t);
  end loop;
  foreach t in array array[
    'workers', 'trades', 'sites', 'permits', 'ppe_items', 'ppe_sub_items', 'companies', 'packages', 'sub_packages', 'package_times',
    'notices', 'meal_breaks', 'certificates', 'ppe_issues', 'late_decisions', 'face_changes', 'leave_requests', 'detail_reports',
    'device_alerts', 'attendance_logs', 'attendance_corrections', 'timecard_reviews', 'timecard_approvals', 'timecard_early_closings'
  ] loop
    execute format('create trigger z_log_update after update on public.%I referencing old table as old_rows new table as new_rows
      for each statement execute function public.log_statement()', t);
  end loop;
  foreach t in array array[
    'trades', 'sites', 'permits', 'ppe_items', 'ppe_sub_items', 'companies', 'packages', 'sub_packages', 'package_times',
    'notices', 'public_holidays', 'meal_breaks', 'certificates', 'ppe_issues'
  ] loop
    execute format('create trigger z_log_delete after delete on public.%I referencing old table as old_rows
      for each statement execute function public.log_statement()', t);
  end loop;
end $$;

-- ------------------------------------------------- what does not change a table

-- For the server only: signing in, exports, and admin accounts, which run without the admin's own session.
create function public.log_admin_event(p_admin uuid, p_action text, p_about text default null, p_changes jsonb default null) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not exists (select 1 from public.profiles where id = p_admin) then
    raise exception 'There is no such admin.' using errcode = '42501';
  end if;
  perform public.write_admin_log(p_admin, public.log_name(p_admin), false, p_action,
    case when p_about is null and p_changes is null then '[]' else jsonb_build_array(
      jsonb_strip_nulls(jsonb_build_object('about', left(p_about, 300)))
      || case when p_changes is null then '{}' else jsonb_build_object('changes', p_changes) end) end, null);
end $$;

-- Tries within one hour are one entry, so that nobody can flood the log from outside. An unknown email is
-- not kept: people type passwords into the wrong box.
create function public.log_failed_sign_in(p_email text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_admin uuid := (select p.id from public.profiles p join auth.users u on u.id = p.id where lower(u.email) = lower(btrim(p_email)));
begin
  insert into public.admin_logs (admin_name, action, items, group_key)
  values ('Not signed in', 'sign_in.failed',
    jsonb_build_array(jsonb_build_object('about', case when v_admin is null then 'An email that no admin has' else 'Account of ' || public.log_name(v_admin) end)),
    concat_ws(' ', 'sign_in.failed', coalesce(v_admin::text, 'unknown'), extract(epoch from date_trunc('hour', now()))))
  on conflict (group_key) do update set times = admin_logs.times + 1;
end $$;

revoke execute on function
  public.write_admin_log(uuid, text, boolean, text, jsonb, text), public.log_name(uuid), public.log_diff(jsonb, jsonb, text[], text[]),
  public.log_item(text, text, jsonb, jsonb), public.log_rows(text, text, jsonb, boolean), public.log_statement(),
  public.log_admin_event(uuid, text, text, jsonb), public.log_failed_sign_in(text)
from public, anon, authenticated, service_role;
grant execute on function public.log_admin_event(uuid, text, text, jsonb), public.log_failed_sign_in(text) to service_role;

-- Everyone with an entry, also an admin who was removed since, with the name they had last.
create view public.admin_log_admins with (security_invoker = true) as
select admin_id as id, (array_agg(admin_name order by id desc))[1] as name
from public.admin_logs where admin_id is not null group by admin_id;
revoke all on public.admin_log_admins from anon, authenticated, service_role;
grant select on public.admin_log_admins to authenticated;
