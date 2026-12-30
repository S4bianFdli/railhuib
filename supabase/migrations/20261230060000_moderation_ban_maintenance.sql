-- Moderator, ban pengguna, mode maintenance, label role komunitas. Hanya menambah objek; kebijakan lama tidak diubah.

create or replace function private.is_contributor() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = (select auth.uid()) and role in ('contributor', 'moderator', 'admin'));
$$;

create or replace function private.is_staff() returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.user_roles where user_id = (select auth.uid()) and role in ('moderator', 'admin'));
$$;
revoke all on function private.is_staff() from public, anon;
grant execute on function private.is_staff() to authenticated;

-- ===== Status KA / keterlambatan: Moderator boleh menulis =====
create policy trip_status_staff_ins on public.trip_status_overrides for insert to authenticated with check ((select private.is_staff()));
create policy trip_status_staff_upd on public.trip_status_overrides for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy trip_status_staff_del on public.trip_status_overrides for delete to authenticated using ((select private.is_staff()));

-- ===== Galeri: moderasi + hapus foto =====
grant delete on public.gallery_photos to authenticated;
create policy gallery_staff_select on public.gallery_photos for select to authenticated using ((select private.is_staff()));
create policy gallery_staff_update on public.gallery_photos for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy gallery_staff_delete on public.gallery_photos for delete to authenticated using ((select private.is_staff()));
create policy gallery_obj_staff_delete on storage.objects for delete to authenticated using (bucket_id = 'gallery-photos' and (select private.is_staff()));

-- ===== Komunitas & chat: moderasi =====
create policy cp_staff_select on public.community_posts for select to authenticated using ((select private.is_staff()));
create policy cp_staff_update on public.community_posts for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy cc_staff_select on public.community_comments for select to authenticated using ((select private.is_staff()));
create policy cc_staff_update on public.community_comments for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy crp_staff_select on public.community_reports for select to authenticated using ((select private.is_staff()));
create policy crp_staff_update on public.community_reports for update to authenticated using ((select private.is_staff())) with check ((select private.is_staff()));
create policy chat_staff_delete on public.chat_messages for delete to authenticated using ((select private.is_staff()));

create or replace function public.admin_community_reports()
returns table (report_id uuid, target_type text, target_id uuid, reason text, reported_at timestamptz, target_body text, target_status text, author_name text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.target_type, r.target_id, r.reason, r.created_at,
    case r.target_type when 'post' then p.body else c.body end,
    case r.target_type when 'post' then p.status else c.status end,
    coalesce(pr.display_name, pr.username, 'Pengguna')
  from public.community_reports r
  left join public.community_posts p on r.target_type = 'post' and p.id = r.target_id
  left join public.community_comments c on r.target_type = 'comment' and c.id = r.target_id
  left join public.profiles pr on pr.id = coalesce(p.author_id, c.author_id)
  where (select private.is_staff()) and r.status = 'open'
  order by r.created_at limit 100;
$$;

-- ===== Ban pengguna =====
create table public.user_bans (
  user_id uuid primary key references auth.users(id) on delete cascade,
  reason text check (reason is null or char_length(reason) <= 300),
  banned_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);
alter table public.user_bans enable row level security;
revoke all on public.user_bans from anon, authenticated;
grant select on public.user_bans to authenticated;
create policy user_bans_admin_select on public.user_bans for select to authenticated using ((select private.is_admin()));
-- penulisan hanya lewat service role (API admin) bersama ban di Supabase Auth

create or replace function public.admin_banned_ids() returns uuid[]
language sql stable security definer set search_path = '' as $$
  select coalesce(array_agg(user_id), '{}') from public.user_bans where (select private.is_admin());
$$;
revoke all on function public.admin_banned_ids() from public, anon;
grant execute on function public.admin_banned_ids() to authenticated;

-- pengguna yang di-ban tidak bisa menulis walau token lama masih berlaku
create or replace function private.community_rate_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer; lim integer;
begin
  if exists (select 1 from public.user_bans where user_id = new.author_id) then raise exception 'Akun dibatasi.' using errcode = 'P0001'; end if;
  if tg_table_name = 'community_posts' then
    select count(*) into n from public.community_posts where author_id = new.author_id and created_at > now() - interval '1 hour'; lim := 10;
  else
    select count(*) into n from public.community_comments where author_id = new.author_id and created_at > now() - interval '1 hour'; lim := 30;
  end if;
  if n >= lim and not (select private.is_admin()) then raise exception 'Terlalu banyak kiriman. Coba lagi nanti.' using errcode = 'P0001'; end if;
  return new;
end $$;

create or replace function private.chat_rate_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if exists (select 1 from public.user_bans where user_id = new.author_id) then raise exception 'Akun dibatasi.' using errcode = 'P0001'; end if;
  select count(*) into n from public.chat_messages where author_id = new.author_id and created_at > now() - interval '1 minute';
  if n >= 8 and not (select private.is_admin()) then raise exception 'Terlalu cepat. Tunggu sebentar.' using errcode = 'P0001'; end if;
  return new;
end $$;

create or replace function private.gallery_upload_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  if exists (select 1 from public.user_bans where user_id = new.uploaded_by) then raise exception 'Akun dibatasi.' using errcode = 'P0001'; end if;
  if (select private.is_contributor()) then return new; end if;
  select count(*) into n from public.gallery_photos where uploaded_by = new.uploaded_by and created_at > now() - interval '24 hours';
  if n >= 10 then raise exception 'Batas unggah harian tercapai. Coba lagi besok.' using errcode = 'P0001'; end if;
  return new;
end $$;

-- ===== Mode maintenance =====
create table public.site_settings (
  key text primary key check (char_length(key) <= 60),
  value jsonb not null default '{}'::jsonb,
  updated_by uuid references auth.users(id) on delete set null,
  updated_at timestamptz not null default now()
);
alter table public.site_settings enable row level security;
revoke all on public.site_settings from anon, authenticated;
grant select on public.site_settings to anon, authenticated;
grant insert, update on public.site_settings to authenticated;
create policy site_settings_select on public.site_settings for select to anon, authenticated using (key = 'maintenance');
create policy site_settings_admin_all_select on public.site_settings for select to authenticated using ((select private.is_admin()));
create policy site_settings_admin_ins on public.site_settings for insert to authenticated with check ((select private.is_admin()));
create policy site_settings_admin_upd on public.site_settings for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));
insert into public.site_settings (key, value) values ('maintenance', '{"enabled": false, "message": ""}') on conflict (key) do nothing;

-- ===== Label role di komunitas (hanya admin/moderator/kontributor yang terlihat) =====
create or replace function private.public_role(p_uid uuid) returns text
language sql stable security definer set search_path = '' as $$
  select role::text from public.user_roles where user_id = p_uid and role in ('admin', 'moderator', 'contributor');
$$;
revoke all on function private.public_role(uuid) from public;
grant execute on function private.public_role(uuid) to anon, authenticated;

create or replace function public.community_feed_v2(p_limit integer default 20, p_before timestamptz default null)
returns table (id uuid, author_name text, author_title text, author_verified boolean, body text, train_number text, created_at timestamptz,
               likes integer, rails integer, comments integer, my_reaction text, mine boolean, author_role text)
language sql stable security invoker set search_path = '' as $$
  select p.id, coalesce(pr.display_name, pr.username, 'Pengguna'), pr.title, coalesce(pr.verified, false), p.body, p.train_number, p.created_at,
    (select count(*)::int from public.community_reactions r where r.post_id = p.id and r.kind = 'like'),
    (select count(*)::int from public.community_reactions r where r.post_id = p.id and r.kind = 'rail'),
    (select count(*)::int from public.community_comments c where c.post_id = p.id and c.status = 'active'),
    (select r.kind from public.community_reactions r where r.post_id = p.id and r.user_id = (select auth.uid())),
    p.author_id = (select auth.uid()),
    private.public_role(p.author_id)
  from public.community_posts p left join public.profiles pr on pr.id = p.author_id
  where p.status = 'active' and (p_before is null or p.created_at < p_before)
  order by p.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;
grant execute on function public.community_feed_v2(integer, timestamptz) to anon, authenticated;

create or replace function public.community_comment_list_v2(p_post uuid)
returns table (id uuid, author_name text, author_title text, author_verified boolean, body text, created_at timestamptz, mine boolean, author_role text)
language sql stable security invoker set search_path = '' as $$
  select c.id, coalesce(pr.display_name, pr.username, 'Pengguna'), pr.title, coalesce(pr.verified, false), c.body, c.created_at, c.author_id = (select auth.uid()),
    private.public_role(c.author_id)
  from public.community_comments c left join public.profiles pr on pr.id = c.author_id
  where c.post_id = p_post and c.status = 'active' order by c.created_at limit 200;
$$;
grant execute on function public.community_comment_list_v2(uuid) to anon, authenticated;

create or replace function public.chat_recent_v2(p_limit integer default 100)
returns table (id uuid, author_name text, author_title text, author_verified boolean, body text, created_at timestamptz, mine boolean, author_role text)
language sql stable security invoker set search_path = '' as $$
  select * from (
    select m.id, coalesce(pr.display_name, pr.username, 'Pengguna'), pr.title, coalesce(pr.verified, false), m.body, m.created_at,
           m.author_id = (select auth.uid()), private.public_role(m.author_id)
    from public.chat_messages m left join public.profiles pr on pr.id = m.author_id
    where m.created_at >= (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')
    order by m.created_at desc limit least(greatest(p_limit, 1), 200)
  ) t order by t.created_at asc
$$;
grant execute on function public.chat_recent_v2(integer) to anon, authenticated;
