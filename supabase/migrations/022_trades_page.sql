-- The Trades page: how much each trade is used, moving workers to another trade, and merging two
-- names for the same trade.

create view public.trade_records with (security_invoker = true) as
select trade, count(*)::int as records, min(attendance_date) as first_day, max(attendance_date) as last_day
from public.attendance_logs
where trade is not null
group by trade;
revoke all on public.trade_records from anon, authenticated, service_role;
grant select on public.trade_records to authenticated;

-- One statement, so that the log has one entry for everyone moved. Attendance records keep the
-- trade the worker had at the time.
create function public.move_workers(p_workers uuid[], p_trade uuid) returns int
language plpgsql set search_path = '' as $$
declare
  v_name text := (select name from public.trades where id = p_trade and is_active);
  v_moved int;
begin
  if v_name is null then
    raise exception 'This trade is not in the list any more, or is switched off.' using errcode = 'P0001';
  end if;
  update public.workers set trade = v_name where id = any (p_workers) and trade is distinct from v_name;
  get diagnostics v_moved = row_count;
  return v_moved;
end $$;

-- Workers and attendance records get the name that stays, and the other one is deleted. Approved
-- timecards hold their own copy, so they keep the name they were approved with.
create function public.merge_trades(p_from uuid, p_into uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_from text;
  v_into text;
  v_records int;
  v_people jsonb;
begin
  if not coalesce(public.is_admin(), false) then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  if p_from = p_into then
    raise exception 'Choose another trade.' using errcode = 'P0001';
  end if;
  -- Always in the same order, so that two merges at once cannot block each other.
  perform 1 from public.trades where id in (p_from, p_into) order by id for update;
  select name into v_from from public.trades where id = p_from;
  select name into v_into from public.trades where id = p_into and is_active;
  if v_from is null or v_into is null then
    raise exception 'This trade is not in the list any more, or is switched off.' using errcode = 'P0001';
  end if;

  -- The entry written below stands for all of it.
  perform set_config('site_pulse.merging', 'on', true);
  select coalesce(jsonb_agg(jsonb_build_object('worker_id', id, 'code', worker_code, 'who', full_name,
      'changes', jsonb_build_array(jsonb_build_object('field', 'trade', 'from', v_from, 'to', v_into))) order by worker_code), '[]')
    into v_people from public.workers where trade = v_from;
  update public.workers set trade = v_into where trade = v_from;
  update public.attendance_logs set trade = v_into where trade = v_from;
  get diagnostics v_records = row_count;
  delete from public.trades where id = p_from;
  perform set_config('site_pulse.merging', '', true);

  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'trade.merged',
    jsonb_build_array(jsonb_build_object('about', v_from, 'changes', jsonb_build_array(
      jsonb_build_object('field', 'merged_into', 'to', v_into),
      jsonb_build_object('field', 'records_changed', 'to', v_records)))) || v_people, null);
end $$;

drop trigger z_log_update on public.workers;
create trigger z_log_update after update on public.workers referencing old table as old_rows new table as new_rows
  for each statement when (current_setting('site_pulse.merging', true) is distinct from 'on') execute function public.log_statement();
drop trigger z_log_delete on public.trades;
create trigger z_log_delete after delete on public.trades referencing old table as old_rows
  for each statement when (current_setting('site_pulse.merging', true) is distinct from 'on') execute function public.log_statement();

revoke execute on function public.move_workers(uuid[], uuid), public.merge_trades(uuid, uuid) from public, anon, authenticated, service_role;
grant execute on function public.move_workers(uuid[], uuid), public.merge_trades(uuid, uuid) to authenticated;
