-- Closing one worker's month early, for someone who goes on leave or resigns, so that they can
-- sign it and an admin can approve it before the month ends.

create table public.timecard_early_closings (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  month date not null check (extract(day from month) = 1),
  last_day date not null,
  kind text not null check (kind in ('Leave', 'Resigned', 'Other')),
  note text check (length(note) <= 300),
  closed_by uuid references public.profiles (id) on delete set null,
  closed_by_name text not null,
  closed_at timestamptz not null default clock_timestamp(),
  -- Taken back by an admin, replaced by another last day, or ended because the worker came back.
  cancelled_at timestamptz,
  cancelled_by_name text,
  check (date_trunc('month', last_day)::date = month),
  check (kind <> 'Other' or btrim(note) <> ''),
  check ((cancelled_at is null) = (cancelled_by_name is null))
);
create unique index timecard_early_closings_one_idx on public.timecard_early_closings (worker_id, month) where cancelled_at is null;
create index timecard_early_closings_by_idx on public.timecard_early_closings (closed_by);
alter table public.timecard_early_closings enable row level security;
create policy "admins read" on public.timecard_early_closings for select to authenticated using ((select public.is_admin()));
revoke all on public.timecard_early_closings from anon, authenticated;
grant all on public.timecard_early_closings to service_role;
grant select on public.timecard_early_closings to authenticated;

-- Those that nobody has approved yet.
create view public.early_closings_to_review with (security_invoker = true) as
select e.*, w.worker_code, w.full_name as worker_name
from public.timecard_early_closings e join public.workers w on w.id = e.worker_id
where e.cancelled_at is null and not exists (
  select 1 from public.timecard_approvals a where a.worker_id = e.worker_id and a.month = e.month and a.reopened_at is null
);
revoke all on public.early_closings_to_review from anon, authenticated;
grant all on public.early_closings_to_review to service_role;
grant select on public.early_closings_to_review to authenticated;

-- As in 016, with early closings.
drop function public.timecards(date, uuid);
-- One row for each worker's month: active workers, and anyone with something on a day.
create function public.timecards(p_month date, p_worker uuid default null)
returns table (
  id uuid, worker_code text, worker_name text, trade text, fin text, wp_company text, payout_company text,
  nt numeric, ot numeric, bonus numeric, other numeric, days_recorded int,
  -- Days to sign, and days that need an admin first.
  unsigned int, blocked int, late int,
  -- before: signing had not started. empty: nothing to sign. running: the month has not ended.
  -- A month that is closed early counts as ended after its last day, and on that day once the worker has finished.
  -- fix, days, worker, ready: what the month waits for. approved: locked.
  state text,
  content text,
  worker_signature_id uuid, worker_signed_at timestamptz,
  approval_id uuid, admin_name text, admin_signature_id uuid, approved_at timestamptz,
  days jsonb,
  -- Only when an admin closed the month early.
  early_last_day date, early_kind text, early_note text, early_by text
)
language sql stable set search_path = '' as $$
  with month as (
    select date_trunc('month', p_month)::date as first, (date_trunc('month', p_month) + interval '1 month - 1 day')::date as last
  ), per_worker as (
    select d.worker_id,
      coalesce(sum(d.nt), 0) as nt, coalesce(sum(d.ot), 0) as ot, coalesce(sum(d.bonus), 0) as bonus, coalesce(sum(d.other), 0) as other,
      count(*) filter (where d.nt is not null)::int as days_recorded,
      count(*) filter (where d.state = 'unsigned')::int as unsigned,
      count(*) filter (where d.state in ('open', 'waiting', 'missed'))::int as blocked,
      count(*) filter (where d.state <> 'leave')::int as to_count,
      (count(*) filter (where d.records @? '$[*] ? (@.late_minutes > 0 && @.late_accepted == null)'))::int as late,
      md5(string_agg(d.day || ' ' || d.content, ';' order by d.day)) as content,
      jsonb_agg(to_jsonb(d) - 'worker_id' order by d.day) as days
    from month, public.timecard_days(month.first, month.last, p_worker) d
    group by d.worker_id
  ), approved as (
    select a.* from public.timecard_approvals a, month
    where a.month = month.first and a.reopened_at is null and (p_worker is null or a.worker_id = p_worker)
  ), signed as (
    select distinct on (s.worker_id) s.* from public.timecard_month_signs s, month
    where s.month = month.first and (p_worker is null or s.worker_id = p_worker)
    order by s.worker_id, s.signed_at desc
  ), early as (
    select e.* from public.timecard_early_closings e, month
    where e.month = month.first and e.cancelled_at is null and (p_worker is null or e.worker_id = p_worker)
  )
  -- Not approved: as it is now.
  select w.id, w.worker_code, w.full_name, w.trade, w.fin, w.named_employer, w.payout_company,
    coalesce(d.nt, 0), coalesce(d.ot, 0), coalesce(d.bonus, 0), coalesce(d.other, 0), coalesce(d.days_recorded, 0),
    coalesce(d.unsigned, 0), coalesce(d.blocked, 0), coalesce(d.late, 0),
    case
      when month.last < public.timecard_start() then 'before'
      when month.last >= public.sg_today() and (e.last_day is null or e.last_day > public.sg_today() or (
        e.last_day = public.sg_today() and not exists (
          select 1 from public.attendance_logs l
          where l.worker_id = w.id and l.attendance_date = e.last_day and (l.clock_out_at is not null or l.missed_clock_out)
        )
      )) then 'running'
      when coalesce(d.to_count, 0) = 0 then 'empty'
      when d.blocked > 0 then 'fix'
      when d.unsigned > 0 then 'days'
      when s.content is distinct from d.content then 'worker'
      else 'ready'
    end,
    d.content,
    case when s.content = d.content then s.signature_id end, case when s.content = d.content then s.signed_at end,
    null::uuid, null::text, null::uuid, null::timestamptz,
    coalesce(d.days, '[]'),
    e.last_day, e.kind, e.note, e.closed_by_name
  from month, public.workers w
  left join per_worker d on d.worker_id = w.id
  left join signed s on s.worker_id = w.id
  left join early e on e.worker_id = w.id
  where (p_worker is null or w.id = p_worker)
    and (w.is_active or d.worker_id is not null or e.worker_id is not null)
    and not exists (select 1 from approved a where a.worker_id = w.id)
  union all
  -- Approved: as it was then.
  select a.worker_id, w.worker_code, c.worker_name, c.trade, c.fin, c.wp_company, c.payout_company,
    c.nt, c.ot, c.bonus, c.other, c.days_recorded, 0, 0, 0, 'approved', c.content,
    c.worker_signature_id, c.worker_signed_at, a.id, a.admin_name, a.signature_id, a.approved_at, c.days,
    c.early_last_day, c.early_kind, c.early_note, c.early_by
  from approved a
  join public.workers w on w.id = a.worker_id
  cross join lateral jsonb_to_record(a.card) c (
    worker_name text, trade text, fin text, wp_company text, payout_company text,
    nt numeric, ot numeric, bonus numeric, other numeric, days_recorded int, content text,
    worker_signature_id uuid, worker_signed_at timestamptz, days jsonb,
    early_last_day date, early_kind text, early_note text, early_by text
  )
$$;

revoke execute on function public.timecards(date, uuid) from public, anon, authenticated;
grant execute on function public.timecards(date, uuid) to authenticated, service_role;

-- Closes all of them or none. Doing it again gives another last day.
create function public.close_timecards_early(p_workers uuid[], p_last_day date, p_kind text, p_note text default null) returns void
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', p_last_day)::date;
  v_name text := (select coalesce(nullif(full_name, ''), 'Admin') from public.profiles where id = auth.uid());
  v_worker uuid;
  v_worker_name text;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can close a month early.' using errcode = '42501';
  end if;
  if p_last_day < public.timecard_start() then
    raise exception 'Signing starts with January 2027.';
  end if;
  if (v_month + interval '1 month')::date <= public.sg_today() then
    raise exception 'This month is already over, so it needs no early closing.';
  end if;
  if p_kind = 'Other' and coalesce(btrim(p_note), '') = '' then
    raise exception 'Write why you close this month early.';
  end if;
  for v_worker, v_worker_name in select id, full_name from public.workers where id = any (p_workers) order by id loop
    perform public.open_timecard(v_worker, v_month);
    if exists (
      select 1 from public.attendance_logs
      where worker_id = v_worker and attendance_date > p_last_day and attendance_date < v_month + interval '1 month'
    ) then
      raise exception '% has attendance after this day. Choose a later last day.', v_worker_name;
    end if;
    update public.timecard_early_closings set cancelled_at = clock_timestamp(), cancelled_by_name = v_name
    where worker_id = v_worker and month = v_month and cancelled_at is null;
    insert into public.timecard_early_closings (worker_id, month, last_day, kind, note, closed_by, closed_by_name)
    values (v_worker, v_month, p_last_day, p_kind, nullif(btrim(p_note), ''), auth.uid(), v_name);
  end loop;
end $$;

create function public.cancel_early_closing(p_worker uuid, p_month date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can change this.' using errcode = '42501';
  end if;
  perform public.open_timecard(p_worker, p_month);
  update public.timecard_early_closings
  set cancelled_at = clock_timestamp(),
      cancelled_by_name = (select coalesce(nullif(full_name, ''), 'Admin') from public.profiles where id = auth.uid())
  where worker_id = p_worker and month = date_trunc('month', p_month)::date and cancelled_at is null;
  if not found then
    raise exception 'This month is not closed early any more. Refresh the page.';
  end if;
end $$;

-- Nobody is stopped from clocking in because their month was closed early. Work after the last day ends
-- the early closing, and opens the month again if it was approved. The approved copy stays in the history.
create function public.reopen_early_month() returns trigger
language plpgsql security definer set search_path = '' as $$
declare
  v_month date := date_trunc('month', new.attendance_date)::date;
  v_last date;
begin
  if (v_month + interval '1 month')::date <= public.sg_today() then
    return new;
  end if;
  -- The same lock as open_timecard, so that this cannot cross an approval.
  perform pg_advisory_xact_lock(hashtextextended(new.worker_id || to_char(new.attendance_date, 'YYYYMM'), 16));
  select last_day into v_last from public.timecard_early_closings
  where worker_id = new.worker_id and month = v_month and cancelled_at is null;
  if v_last is null or new.attendance_date < v_last then
    return new;
  end if;
  -- On the last day itself this is a second shift, or a change of package.
  update public.timecard_approvals
  set reopened_at = now(), reopened_by_name = 'Site Pulse',
      reopen_reason = 'The worker clocked in again on ' || to_char(new.attendance_date, 'FMDD Mon YYYY') || '.'
  where worker_id = new.worker_id and month = v_month and reopened_at is null;
  if new.attendance_date > v_last then
    update public.timecard_early_closings set cancelled_at = clock_timestamp(), cancelled_by_name = 'Site Pulse'
    where worker_id = new.worker_id and month = v_month and cancelled_at is null;
  end if;
  return new;
end $$;
-- Triggers run by name: this one goes before keep_approved_records.
create trigger a_reopen_early_month before insert on public.attendance_logs
  for each row execute function public.reopen_early_month();

revoke execute on function public.close_timecards_early(uuid[], date, text, text), public.cancel_early_closing(uuid, date), public.reopen_early_month()
from public, anon, authenticated;
grant execute on function public.close_timecards_early(uuid[], date, text, text), public.cancel_early_closing(uuid, date) to authenticated;
