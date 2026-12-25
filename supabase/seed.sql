-- Sample data for development. Safe to run more than once.
-- PINs are stored as bcrypt hashes; the plain PIN is noted beside each worker.
-- Do not load these workers into production: their PINs are public.

insert into public.trades (name) values
  ('Carpenter'), ('Rigger'), ('Scaffolder'), ('Signalman'), ('Welder')
on conflict do nothing;

insert into public.sites (name) values ('North Yard'), ('South Yard') on conflict do nothing;
insert into public.permits (name) values
  ('Work at Height'), ('Hot Work'), ('Confined Space'), ('Lifting')
on conflict do nothing;
insert into public.ppe_items (name) values
  ('Safety Helmet'), ('Safety Shoes'), ('Safety Harness'), ('Reflective Vest'), ('Gloves')
on conflict do nothing;

insert into public.ppe_sub_items (ppe_item_id, name)
select p.id, s.name
from (values
  ('Safety Shoes', 'Size 8'), ('Safety Shoes', 'Size 9'), ('Safety Shoes', 'Size 10'),
  ('Safety Harness', 'Single lanyard'), ('Safety Harness', 'Double lanyard'),
  ('Gloves', 'Cotton'), ('Gloves', 'Cut-resistant')
) as s (item, name)
join public.ppe_items p on p.name = s.item
on conflict do nothing;

insert into public.workers (worker_code, full_name, pass_hash, trade) values
  ('W001', 'Tan Wei Ming', '$2b$10$m72tsWu66j.VPD8kakEfFe3jOQaLeOJwi7K.6Wj9.idHO4hvSfVOW', 'Scaffolder'), -- PIN 1234
  ('W002', 'Murugan Selvam', '$2b$10$0k7IQyzHK6G5K9dC1gPL0Ont5BnlrRl/gmuw5KyB7jJu4Qry0BvB6', 'Rigger'), -- PIN 5678
  ('W003', 'Rahman Hossain', '$2b$10$GaT5KunUGNR7Da6QXTupG.dUQC2bWD0IHbu9Eyz7KjIdh8/xXEP/m', 'Welder'), -- PIN 2468
  ('W004', 'Li Jianguo', '$2b$10$Nr5o16Mk0GrkK50eXz.sYOgU4EbnezEije5PHGbS58S/05rBwDkOW', 'Carpenter'), -- PIN 1357
  ('W005', 'Arjun Kumar', '$2b$10$4sMxHtWCLJwy5iMKW8ZlYO3cilBeypM6FB6xxYYA9v0iVLUZR4ovq', 'Signalman') -- PIN 8642
on conflict (worker_code) do nothing;

-- CSA and Lifting carry example coordinates; Scaffolding has none, so its
-- geofence check is skipped. Replace these with your real site in /admin/packages.
insert into public.packages (code, name, site_lat, site_lng, geofence_radius_m) values
  ('CSA', 'Civil, Structural & Architectural', 1.4491, 103.7950, 500),
  ('SCAFF', 'Scaffolding', null, null, 500),
  ('LIFT', 'Lifting', 1.4491, 103.7950, 300)
on conflict (code) do nothing;

insert into public.sub_packages (package_id, code, name)
select p.id, s.code, s.name
from public.packages p
cross join (values
  ('FAB-B1', 'FAB B1'),
  ('L2', 'L2'),
  ('L3', 'L3'),
  ('WT', 'Water Tank')
) as s (code, name)
where p.code in ('CSA', 'SCAFF', 'LIFT')
on conflict (package_id, code) do nothing;
