-- Galeri sarana, aturan KA->sarana, penampakan (sightings) dan voting. Aditif: tanpa DROP, tanpa mengubah tabel lama.
-- Unggah galeri: hanya contributor & admin (dicek di database). Penampakan/voting: pengguna masuk.
-- Penilaian komunitas BUKAN verifikasi resmi.

create or replace function private.is_contributor() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = (select auth.uid()) and role in ('contributor', 'admin'));
$$;
revoke all on function private.is_contributor() from public, anon;
grant execute on function private.is_contributor() to authenticated;

create table public.gallery_photos (
  id uuid primary key default gen_random_uuid(),
  sarana_kind text not null default 'locomotive' check (sarana_kind in ('locomotive','krl','krd','krde','special','other')),
  sarana_class text not null check (length(sarana_class) between 1 and 40),
  unit_number text check (unit_number is null or length(unit_number) <= 40),
  depot text check (depot is null or length(depot) <= 20),
  livery_id uuid references public.liveries(id),
  livery_text text check (livery_text is null or length(livery_text) <= 80),
  caption text check (caption is null or length(caption) <= 300),
  photographer_name text not null check (length(photographer_name) between 1 and 80),
  storage_path text not null check (length(storage_path) between 1 and 300),
  taken_on date,
  uploaded_by uuid not null references auth.users(id),
  status text not null default 'published' check (status in ('published','hidden','rejected')),
  moderated_by uuid references auth.users(id),
  moderated_at timestamptz,
  moderation_note text check (moderation_note is null or length(moderation_note) <= 300),
  created_at timestamptz not null default now()
);
create index gallery_photos_class_idx on public.gallery_photos (lower(sarana_class)) where status = 'published';
create index gallery_photos_created_idx on public.gallery_photos (created_at desc);
alter table public.gallery_photos enable row level security;
create policy gallery_select on public.gallery_photos for select to anon, authenticated
  using (status = 'published' or uploaded_by = (select auth.uid()) or private.is_admin());
create policy gallery_insert on public.gallery_photos for insert to authenticated
  with check (private.is_contributor() and uploaded_by = (select auth.uid()) and status = 'published' and moderated_by is null);
create policy gallery_admin_update on public.gallery_photos for update to authenticated
  using (private.is_admin()) with check (private.is_admin());
grant select on public.gallery_photos to anon, authenticated;
grant insert on public.gallery_photos to authenticated;
grant update (status, moderated_by, moderated_at, moderation_note) on public.gallery_photos to authenticated;

create table public.train_loco_rules (
  id uuid primary key default gen_random_uuid(),
  match_type text not null check (match_type in ('name','number')),
  match_value text not null check (length(match_value) between 1 and 120),
  sarana_class text not null check (length(sarana_class) between 1 and 40),
  depot text check (depot is null or length(depot) <= 20),
  livery_text text check (livery_text is null or length(livery_text) <= 80),
  notes text check (notes is null or length(notes) <= 300),
  active boolean not null default true,
  created_by uuid references auth.users(id),
  created_at timestamptz not null default now()
);
create unique index train_loco_rules_uq on public.train_loco_rules (match_type, lower(match_value), sarana_class, coalesce(depot,''), coalesce(livery_text,''));
alter table public.train_loco_rules enable row level security;
create policy rules_select on public.train_loco_rules for select to anon, authenticated using (active or private.is_admin());
create policy rules_admin_write on public.train_loco_rules for all to authenticated using (private.is_admin()) with check (private.is_admin());
grant select on public.train_loco_rules to anon, authenticated;
grant insert, update, delete on public.train_loco_rules to authenticated;

create table public.train_sightings (
  id uuid primary key default gen_random_uuid(),
  train_number text not null check (length(train_number) between 1 and 20),
  train_name text check (train_name is null or length(train_name) <= 120),
  observed_on date not null default current_date,
  sarana_kind text not null default 'locomotive' check (sarana_kind in ('locomotive','krl','krd','krde','special','other')),
  unit_number text not null check (length(unit_number) between 2 and 40),
  sarana_class text check (sarana_class is null or length(sarana_class) <= 40),
  depot text check (depot is null or length(depot) <= 20),
  note text check (note is null or length(note) <= 300),
  submitted_by uuid not null default auth.uid() references auth.users(id),
  status text not null default 'active' check (status in ('active','hidden')),
  created_at timestamptz not null default now(),
  unique (submitted_by, train_number, observed_on, unit_number)
);
create index train_sightings_train_idx on public.train_sightings (train_number, observed_on desc);
alter table public.train_sightings enable row level security;
create policy sightings_select on public.train_sightings for select to anon, authenticated
  using (status = 'active' or submitted_by = (select auth.uid()) or private.is_admin());
create policy sightings_insert on public.train_sightings for insert to authenticated
  with check (submitted_by = (select auth.uid()) and status = 'active');
create policy sightings_admin_update on public.train_sightings for update to authenticated
  using (private.is_admin()) with check (private.is_admin());
grant select on public.train_sightings to anon, authenticated;
grant insert (train_number, train_name, observed_on, sarana_kind, unit_number, sarana_class, depot, note) on public.train_sightings to authenticated;
grant update (status) on public.train_sightings to authenticated;

create table public.sighting_votes (
  sighting_id uuid not null references public.train_sightings(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id),
  vote smallint not null check (vote in (1, -1)),
  created_at timestamptz not null default now(),
  primary key (sighting_id, user_id)
);
alter table public.sighting_votes enable row level security;
create policy votes_select_own on public.sighting_votes for select to authenticated using (user_id = (select auth.uid()));
create policy votes_insert on public.sighting_votes for insert to authenticated
  with check (user_id = (select auth.uid())
    and not exists (select 1 from public.train_sightings s where s.id = sighting_id and s.submitted_by = (select auth.uid())));
create policy votes_update on public.sighting_votes for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
grant select on public.sighting_votes to authenticated;
grant insert (sighting_id, vote) on public.sighting_votes to authenticated;
grant update (vote) on public.sighting_votes to authenticated;

-- Penampakan terbaru untuk satu nomor KA + hasil voting komunitas (bukan verifikasi resmi).
create function public.train_sightings_for(p_train_number text, p_limit integer default 10)
returns table (id uuid, observed_on date, sarana_kind text, unit_number text, sarana_class text, depot text, note text,
               created_at timestamptz, agree bigint, disagree bigint, my_vote smallint, mine boolean)
language sql stable security definer set search_path = '' as $$
  select s.id, s.observed_on, s.sarana_kind, s.unit_number, s.sarana_class, s.depot, s.note, s.created_at,
    count(v.*) filter (where v.vote = 1), count(v.*) filter (where v.vote = -1),
    (select vv.vote from public.sighting_votes vv where vv.sighting_id = s.id and vv.user_id = (select auth.uid())),
    s.submitted_by = (select auth.uid())
  from public.train_sightings s left join public.sighting_votes v on v.sighting_id = s.id
  where s.train_number = p_train_number and s.status = 'active'
  group by s.id
  order by s.observed_on desc, s.created_at desc
  limit least(greatest(p_limit, 1), 50);
$$;
revoke all on function public.train_sightings_for(text, integer) from public;
grant execute on function public.train_sightings_for(text, integer) to anon, authenticated;

-- Foto sarana untuk sebuah KA: aturan (nomor lebih diutamakan daripada nama) -> kelas -> foto galeri terbaru yang terbit.
create function public.train_loco_photo(p_train_number text, p_train_name text default null)
returns table (photo_id uuid, storage_path text, photographer_name text, sarana_class text, unit_number text, depot text, livery_text text, rule_note text)
language sql stable security invoker set search_path = '' as $$
  with r as (
    select * from public.train_loco_rules
    where active and ((match_type = 'number' and lower(match_value) = lower(p_train_number))
                   or (match_type = 'name' and p_train_name is not null and lower(match_value) = lower(p_train_name)))
    order by (match_type = 'number') desc, created_at desc
    limit 1
  )
  select g.id, g.storage_path, g.photographer_name, r.sarana_class, g.unit_number, coalesce(g.depot, r.depot), coalesce(g.livery_text, l.name, r.livery_text), r.notes
  from r
  left join lateral (
    select * from public.gallery_photos gp
    where gp.status = 'published' and lower(gp.sarana_class) = lower(r.sarana_class)
      and (r.depot is null or lower(gp.depot) = lower(r.depot))
      and (r.livery_text is null or lower(gp.livery_text) = lower(r.livery_text))
    order by gp.created_at desc limit 1
  ) g on true
  left join public.liveries l on l.id = g.livery_id;
$$;
grant execute on function public.train_loco_photo(text, text) to anon, authenticated;

-- Bucket foto galeri: publik (dibaca lewat URL), 3 MB, hanya gambar. Unggah: contributor/admin ke folder uid sendiri.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('gallery-photos', 'gallery-photos', true, 3145728, array['image/jpeg','image/png','image/webp'])
on conflict (id) do nothing;
create policy gallery_obj_insert on storage.objects for insert to authenticated
  with check (bucket_id = 'gallery-photos' and private.is_contributor() and (storage.foldername(name))[1] = (select auth.uid())::text);
create policy gallery_obj_admin_delete on storage.objects for delete to authenticated
  using (bucket_id = 'gallery-photos' and private.is_admin());
