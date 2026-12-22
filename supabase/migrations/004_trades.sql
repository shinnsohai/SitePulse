-- A managed list of trades, and the worker's trade saved on each attendance
-- record. The name itself is the key: renaming a trade updates it everywhere,
-- while moving a worker to another trade leaves old records alone.

create table public.trades (
  id uuid primary key default gen_random_uuid(),
  name text not null unique check (name = btrim(name) and name <> ''),
  is_active boolean not null default true,
  created_at timestamptz not null default now()
);
create unique index trades_name_any_case_idx on public.trades (lower(name));

-- Trades typed by hand so far. Capitals win over lower case.
update public.workers set trade = nullif(btrim(trade), '');
insert into public.trades (name)
select distinct on (lower(trade)) trade from public.workers
where trade is not null
order by lower(trade), trade collate "C";
update public.workers w set trade = t.name from public.trades t where lower(w.trade) = lower(t.name);

alter table public.workers
  add foreign key (trade) references public.trades (name) on update cascade on delete restrict;

-- The best answer for older records is the worker's trade today.
alter table public.attendance_logs add column trade text;
update public.attendance_logs l set trade = w.trade from public.workers w where w.id = l.worker_id;
alter table public.attendance_logs
  add foreign key (trade) references public.trades (name) on update cascade on delete restrict;

create index workers_trade_idx on public.workers (trade);
create index attendance_logs_trade_idx on public.attendance_logs (trade, attendance_date desc);

-- Rebuilt so that "trade" is the one on the record.
drop view public.attendance_report;
create view public.attendance_report with (security_invoker = true) as
select
  l.*,
  w.worker_code,
  w.full_name as worker_name,
  p.code as package_code,
  p.name as package_name,
  p.geofence_radius_m,
  s.code as sub_package_code,
  s.name as sub_package_name
from public.attendance_logs l
join public.workers w on w.id = l.worker_id
join public.packages p on p.id = l.package_id
join public.sub_packages s on s.id = l.sub_package_id;

revoke all on public.attendance_report from anon, authenticated;
grant all on public.attendance_report to service_role;
grant select on public.attendance_report to authenticated;

alter table public.trades enable row level security;
create policy "admins manage trades" on public.trades for all to authenticated
  using ((select public.is_admin())) with check ((select public.is_admin()));
revoke all on public.trades from anon, authenticated;
grant all on public.trades to service_role;
grant select, insert, update, delete on public.trades to authenticated;
