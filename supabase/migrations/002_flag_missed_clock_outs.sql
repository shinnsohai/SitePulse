-- Flags records left open too long, for one worker or for everyone. The first
-- version ran only when that same worker clocked in again, so someone who left
-- the company stayed "Clocked In" for ever.

drop function if exists public.close_missed_shifts(uuid, integer);

create function public.flag_missed_clock_outs(p_max_hours integer, p_worker_id uuid default null)
returns void
language sql set search_path = '' as $$
  update public.attendance_logs
  set missed_clock_out = true,
      status = 'Flagged',
      flag_reason = concat_ws('; ', flag_reason, 'Missed Clock Out')
  where (p_worker_id is null or worker_id = p_worker_id)
    and clock_out_at is null
    and not missed_clock_out
    and clock_in_at <= now() - make_interval(hours => p_max_hours);
$$;

revoke execute on function public.flag_missed_clock_outs(integer, uuid) from public, anon, authenticated;
grant execute on function public.flag_missed_clock_outs(integer, uuid) to service_role;
