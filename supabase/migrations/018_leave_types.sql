-- Annual and urgent leave as types of their own. "Leave" stays for requests from before.
-- Safe to run while the earlier version of the app is still live.
alter table public.leave_requests drop constraint leave_requests_kind_check;
alter table public.leave_requests add constraint leave_requests_kind_check
  check (kind in ('Annual leave', 'Urgent leave', 'MC', 'Leave', 'Other'));
