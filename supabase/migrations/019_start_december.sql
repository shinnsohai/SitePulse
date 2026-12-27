-- Timecards start in December 2026 instead of January 2027.
-- Safe to run while the earlier version of the app is still live, and safe to run twice.

create or replace function public.timecard_start() returns date
language sql immutable set search_path = '' as $$ select date '2026-12-01' $$;

-- Three functions name the first month in a message. Only those words change.
do $$
declare
  f regprocedure;
begin
  foreach f in array array[
    'public.adjust_timecard(uuid, date, numeric, text)',
    'public.add_timecard_signs(uuid, jsonb, uuid, uuid, text, text)',
    'public.close_timecards_early(uuid[], date, text, text)'
  ]::regprocedure[] loop
    execute replace(pg_get_functiondef(f), 'January 2027', 'December 2026');
  end loop;
end $$;

-- The only public holiday of that month. It colours the day on the sheet.
insert into public.public_holidays (day, name) values ('2026-12-25', 'Christmas Day') on conflict (day) do nothing;
