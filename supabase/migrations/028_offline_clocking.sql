-- Clockings that a phone kept while it had no internet, and sent later.
-- Safe to run while the earlier version of the app is still live.

-- Each clocking has its own number, made on the phone, so that one sent twice counts once.
alter table public.attendance_logs
  add column clock_in_key uuid unique,
  add column clock_out_key uuid unique;

-- When the phone sent it. Empty for a clocking made with internet.
alter table public.clock_devices add column received_at timestamptz;

-- What arrived but does not fit: an admin decides. Nothing that a phone sends is thrown away.
create table public.held_clockings (
  id uuid primary key default gen_random_uuid(),
  key uuid not null unique,
  worker_id uuid not null references public.workers (id) on delete cascade,
  side text not null check (side in ('in', 'out')),
  at timestamptz not null,
  received_at timestamptz not null default now(),
  reason text not null,
  shift text check (shift in ('Day', 'Night')),
  package_name text,
  sub_package_name text,
  lat double precision,
  lng double precision,
  photo_url text, -- object path inside the private face-captures bucket
  kiosk text,
  done_at timestamptz,
  done_by_name text
);
create index held_clockings_worker_idx on public.held_clockings (worker_id);
create index held_clockings_waiting_idx on public.held_clockings (at) where done_at is null;

alter table public.held_clockings enable row level security;
create policy "admins read held clockings" on public.held_clockings for select to authenticated using ((select public.is_admin()));
create policy "own companies only" on public.held_clockings as restrictive for all to authenticated
  using ((select public.sees_all_companies()) or worker_id in (select id from public.workers))
  with check ((select public.sees_all_companies()) or worker_id in (select id from public.workers));

create view public.held_clockings_report with (security_invoker = true) as
select h.*, w.worker_code, w.full_name as worker_name
from public.held_clockings h join public.workers w on w.id = h.worker_id;

revoke all on public.held_clockings, public.held_clockings_report from anon, authenticated;
grant all on public.held_clockings, public.held_clockings_report to service_role;
grant select on public.held_clockings, public.held_clockings_report to authenticated;

-- An admin has dealt with it, such as by correcting the times.
create function public.close_held_clocking(p_id uuid) returns void
language plpgsql security definer set search_path = '' as $$
declare
  h public.held_clockings%rowtype;
  w public.workers%rowtype;
begin
  if not public.is_admin() then
    raise exception 'Only admins can do this.' using errcode = '42501';
  end if;
  select * into h from public.held_clockings where id = p_id and done_at is null for update;
  if not found then
    raise exception 'Another admin has already closed this. Refresh the page.';
  end if;
  select * into w from public.workers where id = h.worker_id;
  if not (public.sees_all_companies() or coalesce(array[w.named_employer, w.payout_company] && public.my_companies(), false)) then
    raise exception 'This worker belongs to another company.';
  end if;
  update public.held_clockings set done_at = now(), done_by_name = public.log_name(auth.uid()) where id = p_id;
  perform public.write_admin_log(auth.uid(), public.log_name(auth.uid()), false, 'held.closed',
    jsonb_build_array(jsonb_build_object('worker_id', w.id, 'code', w.worker_code, 'who', w.full_name, 'changes', '[]'::jsonb)), null);
end $$;
revoke all on function public.close_held_clocking(uuid) from public, anon, authenticated;
grant execute on function public.close_held_clocking(uuid) to authenticated;
