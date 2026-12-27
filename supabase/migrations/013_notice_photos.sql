-- Notices with photos, which admins can edit and delete.

alter table public.notices
  add column photos text[] not null default '{}' constraint notices_photos_check check (cardinality(photos) <= 5),
  add column edited_at timestamptz,
  add column edited_by_name text;

-- New words or photos have been read by nobody, so everyone is asked again.
-- A new audience or last day does not change what people have read.
create function public.edit_notice() returns trigger
language plpgsql security definer set search_path = '' as $$
begin
  if (new.body, new.body_bn, new.body_ta, new.body_zh, new.photos)
     is distinct from (old.body, old.body_bn, old.body_ta, old.body_zh, old.photos) then
    new.edited_at := now();
    new.edited_by_name := (select full_name from public.profiles where id = auth.uid());
    delete from public.notice_reads where notice_id = new.id;
  end if;
  return new;
end $$;
create trigger edit_notice before update on public.notices
  for each row execute function public.edit_notice();
revoke execute on function public.edit_notice() from public, anon, authenticated;

-- The same view, with the new columns.
drop view public.notices_report;
create view public.notices_report with (security_invoker = true) as
select n.*, p.name as package_name, p.site as package_site,
  n.ended_at is null and (n.ends_on is null or n.ends_on >= (now() at time zone 'Asia/Singapore')::date) as is_shown,
  (select count(*) from public.notice_audience a where a.notice_id = n.id)::int as audience_count,
  (select count(*) from public.notice_reads r where r.notice_id = n.id)::int as read_count
from public.notices n
left join public.packages p on p.id = n.package_id;

create policy "admins delete notices" on public.notices for delete to authenticated using ((select public.is_admin()));
grant delete on public.notices to authenticated;
grant insert (photos) on public.notices to authenticated;
grant update (body, body_bn, body_ta, body_zh, site, package_id, ends_on, photos) on public.notices to authenticated;
revoke all on public.notices_report from anon, authenticated;
grant all on public.notices_report to service_role;
grant select on public.notices_report to authenticated;

-- Private, like the PPE photos: the server uploads, admins read by signed URL.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('notice-photos', 'notice-photos', false, 1048576, array['image/jpeg'])
on conflict (id) do update
  set public = excluded.public,
      file_size_limit = excluded.file_size_limit,
      allowed_mime_types = excluded.allowed_mime_types;
create policy "admins read notice photos" on storage.objects for select to authenticated
  using (bucket_id = 'notice-photos' and (select public.is_admin()));
