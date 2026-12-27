-- An admin marks finished days as reviewed while the month still runs. A review locks nothing and
-- carries no e-sign: the month is still approved once, at its end.
-- Safe to run while the earlier version of the app is still live.

-- One review of one day, with the hours as they were then. As with signs, the newest row of a day
-- counts, and only while the hours are still the same.
create table public.timecard_reviews (
  id uuid primary key default gen_random_uuid(),
  worker_id uuid not null references public.workers (id) on delete cascade,
  day date not null,
  nt numeric(4, 2) not null,
  ot numeric(4, 2) not null,
  bonus numeric(4, 2) not null,
  other numeric(4, 2) not null,
  packages text not null,
  content text not null,
  reviewed_by uuid references public.profiles (id) on delete set null,
  reviewed_by_name text not null,
  reviewed_at timestamptz not null default clock_timestamp(),
  -- Taken back by an admin.
  undone_at timestamptz,
  undone_by_name text,
  check ((undone_at is null) = (undone_by_name is null))
);
create index timecard_reviews_day_idx on public.timecard_reviews (worker_id, day, reviewed_at desc);
create index timecard_reviews_by_idx on public.timecard_reviews (reviewed_by);
alter table public.timecard_reviews enable row level security;
create policy "admins read" on public.timecard_reviews for select to authenticated using ((select public.is_admin()));
revoke all on public.timecard_reviews from anon, authenticated;
grant all on public.timecard_reviews to service_role;
grant select on public.timecard_reviews to authenticated;

-- The review that counts for each day, if its content is still that of the day.
create view public.timecard_last_reviews with (security_invoker = true) as
select * from (select distinct on (worker_id, day) * from public.timecard_reviews order by worker_id, day, reviewed_at desc) r
where undone_at is null;
revoke all on public.timecard_last_reviews from anon, authenticated;
grant all on public.timecard_last_reviews to service_role;
grant select on public.timecard_last_reviews to authenticated;

-- For each worker, how many finished days of the month nobody has reviewed yet.
create function public.timecard_review_counts(p_month date) returns table (id uuid, to_review int)
language sql stable set search_path = '' as $$
  select d.worker_id, count(*)::int
  from public.timecard_days(date_trunc('month', p_month)::date, (date_trunc('month', p_month) + interval '1 month - 1 day')::date) d
  left join public.timecard_last_reviews r on r.worker_id = d.worker_id and r.day = d.day and r.content = d.content
  where d.state in ('unsigned', 'signed') and r.id is null
  group by d.worker_id
$$;

-- One day of everyone who has something on it. An approved month shows the day as it was approved.
create function public.timecards_of_day(p_day date)
returns table (id uuid, worker_code text, worker_name text, trade text, approved boolean, day jsonb, reviewed_by_name text, reviewed_at timestamptz)
language sql stable set search_path = '' as $$
  with approved as (
    select a.worker_id, a.card from public.timecard_approvals a
    where a.month = date_trunc('month', p_day)::date and a.reopened_at is null
  ), shown as (
    select d.worker_id, false as approved, to_jsonb(d) - 'worker_id' as day
    from public.timecard_days(p_day, p_day) d
    where not exists (select 1 from approved a where a.worker_id = d.worker_id)
    union all
    select a.worker_id, true, e.day
    from approved a cross join lateral jsonb_array_elements(a.card -> 'days') e (day)
    where e.day ->> 'day' = p_day::text
  )
  select w.id, w.worker_code, w.full_name, w.trade, s.approved, s.day, r.reviewed_by_name, r.reviewed_at
  from shown s
  join public.workers w on w.id = s.worker_id
  left join public.timecard_last_reviews r on r.worker_id = s.worker_id and r.day = p_day and r.content = s.day ->> 'content'
$$;

-- Reviews those of the given days that can be reviewed. p_seen: {"<worker id>": {"2026-12-04": "<content>"}}.
-- A day whose hours changed since they were on the screen is left out. Gives how many were.
create function public.review_timecard_days(p_seen jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_name text := (select coalesce(nullif(full_name, ''), 'Admin') from public.profiles where id = auth.uid());
  v_first date;
  v_last date;
  v_good int;
  v_all int;
  s record;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review timecards.' using errcode = '42501';
  end if;
  select min(d.key::date), max(d.key::date), count(*) into v_first, v_last, v_all
  from jsonb_each(p_seen) w cross join lateral jsonb_each_text(w.value) d;
  if v_first is null then
    raise exception 'Choose at least one day.';
  end if;
  if v_first < public.timecard_start() then
    raise exception 'Timecards start with December 2026.';
  end if;
  -- In one order, so that two admins at once cannot block each other.
  for s in
    select distinct w.key::uuid as worker_id, date_trunc('month', d.key::date)::date as month
    from jsonb_each(p_seen) w cross join lateral jsonb_each_text(w.value) d order by 1, 2
  loop
    perform public.open_timecard(s.worker_id, s.month);
  end loop;
  with good as (
    select d.* from public.timecard_days(v_first, v_last) d
    where d.state in ('unsigned', 'signed') and p_seen -> d.worker_id::text ->> d.day::text = d.content
  ), added as (
    insert into public.timecard_reviews (worker_id, day, nt, ot, bonus, other, packages, content, reviewed_by, reviewed_by_name)
    select g.worker_id, g.day, coalesce(g.nt, 0), coalesce(g.ot, 0), coalesce(g.bonus, 0), coalesce(g.other, 0), coalesce(g.packages, ''),
      g.content, auth.uid(), v_name
    from good g
    -- Already reviewed as shown: a second tap needs nothing more.
    where not exists (
      select 1 from public.timecard_last_reviews r where r.worker_id = g.worker_id and r.day = g.day and r.content = g.content
    )
  )
  select count(*) into v_good from good;
  return v_all - v_good;
end $$;

-- Every finished day of these workers' months. p_seen: {"<worker id>": "<content of the month>"}.
-- A worker whose month changed since it was on the screen is left out. Gives how many were.
create function public.review_timecard_months(p_month date, p_seen jsonb) returns int
language plpgsql security definer set search_path = '' as $$
declare
  v_first date := date_trunc('month', p_month)::date;
  v_worker uuid;
  v_days jsonb;
  v_same int;
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review timecards.' using errcode = '42501';
  end if;
  for v_worker in select key::uuid from jsonb_each_text(p_seen) order by 1 loop
    perform public.open_timecard(v_worker, v_first);
  end loop;
  with days as (
    select d.* from public.timecard_days(v_first, (v_first + interval '1 month - 1 day')::date) d where p_seen ? d.worker_id::text
  ), same as (
    -- The same content as in timecards().
    select worker_id, jsonb_object_agg(day, content) filter (where state in ('unsigned', 'signed')) as finished
    from days group by worker_id
    having md5(string_agg(day || ' ' || content, ';' order by day)) = p_seen ->> worker_id::text
  )
  select count(*), jsonb_object_agg(worker_id, finished) filter (where finished is not null) into v_same, v_days from same;
  if v_days is not null then
    perform public.review_timecard_days(v_days);
  end if;
  return (select count(*) from jsonb_each_text(p_seen)) - v_same;
end $$;

create function public.undo_timecard_review(p_worker uuid, p_day date) returns void
language plpgsql security definer set search_path = '' as $$
begin
  if not public.is_admin() then
    raise exception 'Only an admin can review timecards.' using errcode = '42501';
  end if;
  perform public.open_timecard(p_worker, p_day);
  update public.timecard_reviews
  set undone_at = clock_timestamp(),
      undone_by_name = (select coalesce(nullif(full_name, ''), 'Admin') from public.profiles where id = auth.uid())
  where id = (select r.id from public.timecard_last_reviews r where r.worker_id = p_worker and r.day = p_day);
  if not found then
    raise exception 'This day is not reviewed any more. Refresh the page.';
  end if;
end $$;

revoke execute on function
  public.timecard_review_counts(date), public.timecards_of_day(date), public.review_timecard_days(jsonb),
  public.review_timecard_months(date, jsonb), public.undo_timecard_review(uuid, date)
from public, anon, authenticated;
-- The first two run as whoever asks, so an admin sees only what an admin may.
grant execute on function
  public.timecard_review_counts(date), public.timecards_of_day(date), public.review_timecard_days(jsonb),
  public.review_timecard_months(date, jsonb), public.undo_timecard_review(uuid, date)
to authenticated;
