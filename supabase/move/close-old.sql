-- Move day, in the OLD project, once the "Back soon" page is on.
-- Stops the timed jobs, and refuses every change to the data, so nothing can be saved here after the copy.
-- Undo it with reopen-old.sql.
begin;

select cron.alter_job(jobid, active := false) from cron.job where jobname in ('site-pulse-reminders', 'site-pulse-job-history');

create or replace function public.moving_closed() returns trigger
language plpgsql set search_path = '' as $$
begin
  raise exception 'Site Pulse is moving. Nothing can be saved here.' using errcode = '25006';
end $$;
revoke all on function public.moving_closed() from public, anon, authenticated;

do $$
declare
  t regclass;
begin
  for t in select c.oid from pg_class c where c.relnamespace = 'public'::regnamespace and c.relkind = 'r' loop
    execute format('drop trigger if exists moving_closed on %s', t);
    execute format('create trigger moving_closed before insert or update or delete or truncate on %s
      for each statement execute function public.moving_closed()', t);
  end loop;
end $$;

commit;
select 'The old project is closed.' as result;
