-- Going back: lets the OLD project save again and starts its timed jobs.
-- Only before the new project is open to everyone. Turn off the jobs of the new project first, if they run.
begin;
drop function if exists public.moving_closed() cascade;
select cron.alter_job(jobid, active := true) from cron.job where jobname in ('site-pulse-reminders', 'site-pulse-job-history');
commit;
select 'The old project is open again.' as result;
