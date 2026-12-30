-- Admins delete workers, correct a Worker ID, and see why someone cannot sign in.
-- Safe to run while the earlier version of the app is still live.

-- ------------------------------------------------------------ signing in

-- How many wrong PINs, and whether they are locked. Never the PIN itself.
grant select (failed_attempts, locked_until, must_change_pin) on public.workers to authenticated;
grant update (worker_code) on public.workers to authenticated;

-- A corrected Worker ID goes into the logs. The rest of this function stays as it is.
do $$
declare
  v_old text := pg_get_functiondef('public.log_item(text, text, jsonb, jsonb)'::regprocedure);
  v_new text := replace(v_old, 'array[''full_name'', ''trade'', ''designation''', 'array[''worker_code'', ''full_name'', ''trade'', ''designation''');
begin
  if v_new = v_old then raise exception 'log_item has changed, so this script does not fit any more.'; end if;
  execute v_new;
end $$;

-- ------------------------------------------------------------ deleting a worker

-- As before, but what belongs to a worker may go along when the worker is deleted.
create or replace function public.own_companies_only() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  r jsonb;
  v_worker uuid;
begin
  if auth.uid() is not null and not public.sees_all_companies() then
    r := case when tg_op = 'DELETE' then to_jsonb(old) else to_jsonb(new) end;
    v_worker := case tg_argv[0]
      when 'log_id' then (select worker_id from public.attendance_logs where id = (r ->> 'log_id')::uuid)
      when 'leave_id' then (select worker_id from public.leave_requests where id = (r ->> 'leave_id')::uuid)
      else (r ->> 'worker_id')::uuid end;
    -- Only delete_worker gets here, after its own check. The parent row is already gone.
    if tg_op = 'DELETE' and not exists (select 1 from public.workers where id = v_worker) then
      return old;
    end if;
    if not exists (
      select 1 from public.workers w where w.id = v_worker and array[w.named_employer, w.payout_company] && public.my_companies()
    ) then
      raise exception 'This worker belongs to another company.';
    end if;
  end if;
  return case when tg_op = 'DELETE' then old else new end;
end $$;

-- Attendance and PPE still stop a worker from being deleted in any other way, such as in the Table Editor.
create function public.delete_worker(p_worker uuid, p_code text) returns void
language plpgsql security definer set search_path = '' as $$
declare
  w public.workers%rowtype;
  v_records int;
begin
  if not public.is_admin() then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  select * into w from public.workers where id = p_worker for update;
  if not found or not (public.sees_all_companies() or array[w.named_employer, w.payout_company] && public.my_companies()) then
    raise exception 'This worker is not in the list any more. Refresh the page.';
  end if;
  if upper(btrim(p_code)) is distinct from w.worker_code then
    raise exception 'The Worker ID you typed is not the ID of this worker.';
  end if;
  if exists (select 1 from public.timecard_approvals a where a.worker_id = p_worker and a.reopened_at is null) then
    raise exception 'This worker has an approved timecard. A Super Admin must open it first, or switch the worker off instead.';
  end if;

  perform set_config('site_pulse.deleting_worker', 'on', true);
  delete from public.attendance_logs where worker_id = p_worker;
  get diagnostics v_records = row_count;
  delete from public.ppe_issues where worker_id = p_worker;
  -- Everything else goes along by itself.
  delete from public.workers where id = p_worker;
  perform set_config('site_pulse.deleting_worker', '', true);

  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'worker.deleted',
    jsonb_build_array(jsonb_build_object('worker_id', p_worker, 'code', w.worker_code, 'who', w.full_name, 'changes',
      jsonb_build_array(jsonb_build_object('field', 'records_deleted', 'to', v_records)))), null);
end $$;
revoke all on function public.delete_worker(uuid, text) from public, anon, authenticated, service_role;
grant execute on function public.delete_worker(uuid, text) to authenticated;

-- The PPE and certificates of a deleted worker belong to that one entry in the logs.
do $$
declare
  t text;
begin
  foreach t in array array['ppe_issues', 'certificates'] loop
    execute format('drop trigger z_log_delete on public.%I', t);
    execute format('create trigger z_log_delete after delete on public.%I referencing old table as old_rows
      for each statement when (current_setting(''site_pulse.deleting_worker'', true) is distinct from ''on'') execute function public.log_statement()', t);
  end loop;
end $$;
