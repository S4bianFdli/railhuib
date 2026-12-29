-- Komunitas Railfans (dasar): feed, komentar, reaksi, pelaporan, moderasi. Konten komunitas BUKAN informasi resmi operator.
create table if not exists public.community_posts (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 1000),
  train_number text check (train_number is null or length(train_number) between 1 and 12),
  status text not null default 'active' check (status in ('active','hidden','removed')),
  created_at timestamptz not null default now()
);
create index if not exists community_posts_feed_idx on public.community_posts (status, created_at desc);
create table if not exists public.community_comments (
  id uuid primary key default gen_random_uuid(),
  post_id uuid not null references public.community_posts(id) on delete cascade,
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (length(btrim(body)) between 1 and 500),
  status text not null default 'active' check (status in ('active','hidden','removed')),
  created_at timestamptz not null default now()
);
create index if not exists community_comments_post_idx on public.community_comments (post_id, created_at);
create table if not exists public.community_reactions (
  post_id uuid not null references public.community_posts(id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  kind text not null check (kind in ('like','rail')),
  created_at timestamptz not null default now(),
  primary key (post_id, user_id)
);
create table if not exists public.community_reports (
  id uuid primary key default gen_random_uuid(),
  target_type text not null check (target_type in ('post','comment')),
  target_id uuid not null,
  reporter_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  reason text not null check (length(btrim(reason)) between 3 and 300),
  status text not null default 'open' check (status in ('open','resolved','dismissed')),
  handled_by uuid references auth.users(id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  unique (target_type, target_id, reporter_id)
);
alter table public.community_posts enable row level security;
alter table public.community_comments enable row level security;
alter table public.community_reactions enable row level security;
alter table public.community_reports enable row level security;
revoke all on public.community_posts, public.community_comments, public.community_reactions, public.community_reports from public, anon, authenticated;

grant select on public.community_posts, public.community_comments, public.community_reactions to anon, authenticated;
grant insert (body, train_number) on public.community_posts to authenticated;
grant insert (post_id, body) on public.community_comments to authenticated;
grant update (status) on public.community_posts, public.community_comments to authenticated;
grant insert (post_id, kind) on public.community_reactions to authenticated;
grant update (kind) on public.community_reactions to authenticated;
grant delete on public.community_reactions to authenticated;
grant insert (target_type, target_id, reason) on public.community_reports to authenticated;
grant select on public.community_reports to authenticated;
grant update (status, handled_by, handled_at) on public.community_reports to authenticated;

-- posts
create policy cp_select_anon on public.community_posts for select to anon using (status = 'active');
create policy cp_select_auth on public.community_posts for select to authenticated using (status = 'active' or author_id = (select auth.uid()) or (select private.is_admin()));
create policy cp_insert on public.community_posts for insert to authenticated with check (author_id = (select auth.uid()));
create policy cp_update on public.community_posts for update to authenticated
  using (author_id = (select auth.uid()) or (select private.is_admin()))
  with check ((select private.is_admin()) or (author_id = (select auth.uid()) and status = 'removed'));
-- comments
create policy cc_select_anon on public.community_comments for select to anon using (status = 'active');
create policy cc_select_auth on public.community_comments for select to authenticated using (status = 'active' or author_id = (select auth.uid()) or (select private.is_admin()));
create policy cc_insert on public.community_comments for insert to authenticated with check (author_id = (select auth.uid()));
create policy cc_update on public.community_comments for update to authenticated
  using (author_id = (select auth.uid()) or (select private.is_admin()))
  with check ((select private.is_admin()) or (author_id = (select auth.uid()) and status = 'removed'));
-- reactions
create policy cr_select_anon on public.community_reactions for select to anon using (true);
create policy cr_select_auth on public.community_reactions for select to authenticated using (true);
create policy cr_insert on public.community_reactions for insert to authenticated with check (user_id = (select auth.uid()));
create policy cr_update on public.community_reactions for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy cr_delete on public.community_reactions for delete to authenticated using (user_id = (select auth.uid()));
-- reports
create policy crp_insert on public.community_reports for insert to authenticated with check (reporter_id = (select auth.uid()));
create policy crp_select on public.community_reports for select to authenticated using ((select private.is_admin()));
create policy crp_update on public.community_reports for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- perlindungan spam: batas posting per jam
create or replace function private.community_rate_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer; lim integer;
begin
  if tg_table_name = 'community_posts' then
    select count(*) into n from public.community_posts where author_id = new.author_id and created_at > now() - interval '1 hour'; lim := 10;
  else
    select count(*) into n from public.community_comments where author_id = new.author_id and created_at > now() - interval '1 hour'; lim := 30;
  end if;
  if n >= lim and not (select private.is_admin()) then raise exception 'Terlalu banyak kiriman. Coba lagi nanti.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger community_posts_rate before insert on public.community_posts for each row execute function private.community_rate_limit();
create trigger community_comments_rate before insert on public.community_comments for each row execute function private.community_rate_limit();

create or replace function public.community_feed(p_limit integer default 20, p_before timestamptz default null)
returns table (id uuid, author_name text, author_title text, author_verified boolean, body text, train_number text, created_at timestamptz,
               likes integer, rails integer, comments integer, my_reaction text, mine boolean)
language sql stable security invoker set search_path = '' as $$
  select p.id, coalesce(pr.display_name, pr.username, 'Pengguna'), pr.title, coalesce(pr.verified, false), p.body, p.train_number, p.created_at,
    (select count(*)::int from public.community_reactions r where r.post_id = p.id and r.kind = 'like'),
    (select count(*)::int from public.community_reactions r where r.post_id = p.id and r.kind = 'rail'),
    (select count(*)::int from public.community_comments c where c.post_id = p.id and c.status = 'active'),
    (select r.kind from public.community_reactions r where r.post_id = p.id and r.user_id = (select auth.uid())),
    p.author_id = (select auth.uid())
  from public.community_posts p left join public.profiles pr on pr.id = p.author_id
  where p.status = 'active' and (p_before is null or p.created_at < p_before)
  order by p.created_at desc
  limit least(greatest(coalesce(p_limit, 20), 1), 50);
$$;
grant execute on function public.community_feed(integer, timestamptz) to anon, authenticated;

create or replace function public.community_comment_list(p_post uuid)
returns table (id uuid, author_name text, author_title text, author_verified boolean, body text, created_at timestamptz, mine boolean)
language sql stable security invoker set search_path = '' as $$
  select c.id, coalesce(pr.display_name, pr.username, 'Pengguna'), pr.title, coalesce(pr.verified, false), c.body, c.created_at, c.author_id = (select auth.uid())
  from public.community_comments c left join public.profiles pr on pr.id = c.author_id
  where c.post_id = p_post and c.status = 'active' order by c.created_at limit 200;
$$;
grant execute on function public.community_comment_list(uuid) to anon, authenticated;

-- Antrian moderasi (Admin): laporan terbuka beserta isi yang dilaporkan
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
  where (select private.is_admin()) and r.status = 'open'
  order by r.created_at limit 100;
$$;
revoke all on function public.admin_community_reports() from public, anon;
grant execute on function public.admin_community_reports() to authenticated;
