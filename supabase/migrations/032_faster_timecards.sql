-- The list of timecards added up the whole month again for every worker, which took longer with each day worked.
-- Now it adds up once. What it shows stays the same. Running this twice does no harm.

do $$
declare
  old text := pg_get_functiondef('public.timecards(date, uuid)'::regprocedure);
  new text := replace(old, '), per_worker as (', '), per_worker as materialized (');
begin
  if position('per_worker as materialized (' in old) > 0 then return; end if;
  if new = old then raise exception 'The function timecards is not as expected. Nothing was changed.'; end if;
  execute new;
end $$;
