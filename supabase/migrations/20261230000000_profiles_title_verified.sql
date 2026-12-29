-- Manajemen pengguna oleh Admin: gelar (title) dan centang biru (verified). Hanya Admin yang dapat mengubah (RPC + audit log).
alter table public.profiles add column if not exists title text check (title is null or length(title) between 1 and 40);
alter table public.profiles add column if not exists verified boolean not null default false;
grant select (title, verified) on public.profiles to anon, authenticated;
-- sengaja TIDAK ada grant UPDATE pada kedua kolom: pengguna tidak dapat memberi gelar/centang pada diri sendiri.

create or replace function public.admin_list_users(p_q text default null, p_limit integer default 100)
returns table (id uuid, email text, username text, display_name text, title text, verified boolean, role text, created_at timestamptz, last_sign_in_at timestamptz)
language sql stable security definer set search_path = '' as $$
  select p.id, u.email::text, p.username, p.display_name, p.title, p.verified, r.role::text, p.created_at, u.last_sign_in_at
  from public.profiles p
  join auth.users u on u.id = p.id
  left join public.user_roles r on r.user_id = p.id
  where (select private.is_admin())
    and (p_q is null or p_q = '' or u.email ilike '%' || p_q || '%' or p.username ilike '%' || p_q || '%' or p.display_name ilike '%' || p_q || '%')
  order by p.created_at desc
  limit least(greatest(coalesce(p_limit, 100), 1), 200);
$$;
revoke all on function public.admin_list_users(text, integer) from public, anon;
grant execute on function public.admin_list_users(text, integer) to authenticated;

create or replace function public.admin_set_profile_badge(p_user uuid, p_title text, p_verified boolean)
returns jsonb language plpgsql security definer set search_path = '' as $$
declare old public.profiles; new_t text := nullif(btrim(p_title), '');
begin
  if not (select private.is_admin()) then raise exception 'Hanya Admin' using errcode = '42501'; end if;
  select * into old from public.profiles where id = p_user;
  if not found then raise exception 'Pengguna tidak ditemukan' using errcode = 'P0002'; end if;
  update public.profiles set title = new_t, verified = coalesce(p_verified, false) where id = p_user;
  insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
  values (auth.uid(), 'profile.badge', 'profile', p_user::text,
          jsonb_build_object('title', old.title, 'verified', old.verified),
          jsonb_build_object('title', new_t, 'verified', coalesce(p_verified, false)));
  return jsonb_build_object('id', p_user, 'title', new_t, 'verified', coalesce(p_verified, false));
end $$;
revoke all on function public.admin_set_profile_badge(uuid, text, boolean) from public, anon;
grant execute on function public.admin_set_profile_badge(uuid, text, boolean) to authenticated;
