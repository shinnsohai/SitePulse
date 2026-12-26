-- Runs the clock-out reminders every 10 minutes, and with them the deletion of leave photos
-- older than 12 months. Run this once in the Supabase SQL Editor, after migration 012 and
-- after the app is live. Put your app's address in place of YOUR-APP first.
-- Running it again replaces the job.
create extension if not exists pg_cron;
create extension if not exists pg_net;

select cron.schedule('site-pulse-reminders', '*/10 * * * *', $$
  select net.http_post(
    url := 'https://YOUR-APP.vercel.app/api/reminders',
    headers := jsonb_build_object('Authorization', 'Bearer ' || (select job_token from public.app_settings)),
    body := '{}'::jsonb,
    timeout_milliseconds := 60000
  )
$$);

-- The job's own history would otherwise grow for ever.
select cron.schedule('site-pulse-job-history', '0 19 * * *',
  $$delete from cron.job_run_details where end_time < now() - interval '7 days'$$);
