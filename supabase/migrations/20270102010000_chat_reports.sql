-- Laporan pesan chat komunitas. Memakai tabel community_reports yang ada (tanpa tabel baru, tanpa DROP tabel).
-- Chat dihapus otomatis tiap 00.00 WIB, jadi laporan menyimpan salinan pesan (snapshot) saat dilaporkan.
alter table public.community_reports add column if not exists snapshot text check (snapshot is null or char_length(snapshot) <= 400);
alter table public.community_reports drop constraint if exists community_reports_target_type_check;
alter table public.community_reports add constraint community_reports_target_type_check check (target_type in ('post', 'comment', 'chat'));

-- Pengguna masuk melapor pesan orang lain; salinan diambil di server (tidak bisa dipalsukan klien).
create or replace function public.chat_report(p_message_id uuid, p_reason text)
returns void language plpgsql security definer set search_path = '' as $$
declare me uuid := (select auth.uid()); m record; n integer;
begin
  if me is null then raise exception 'Masuk dulu untuk melapor.' using errcode = 'P0001'; end if;
  select c.id, c.author_id, c.body, coalesce(pr.display_name, pr.username, 'Pengguna') as nm into m
    from public.chat_messages c left join public.profiles pr on pr.id = c.author_id where c.id = p_message_id;
  if not found then raise exception 'Pesan tidak ditemukan.' using errcode = 'P0001'; end if;
  if m.author_id = me then raise exception 'Tidak bisa melaporkan pesan sendiri.' using errcode = 'P0001'; end if;
  select count(*) into n from public.community_reports where reporter_id = me and created_at > now() - interval '1 hour';
  if n >= 10 then raise exception 'Terlalu banyak laporan. Coba lagi nanti.' using errcode = 'P0001'; end if;
  insert into public.community_reports (target_type, target_id, reporter_id, reason, snapshot)
    values ('chat', m.id, me, left(btrim(coalesce(nullif(btrim(p_reason), ''), 'Melanggar aturan')), 300), left(m.nm || ': ' || m.body, 400))
    on conflict (target_type, target_id, reporter_id) do nothing;
end $$;
revoke all on function public.chat_report(uuid, text) from public, anon;
grant execute on function public.chat_report(uuid, text) to authenticated;

-- Daftar laporan terbuka untuk staf (kiriman, komentar, chat). Fungsi baru; yang lama tidak diubah.
create or replace function public.admin_community_reports_v2()
returns table (report_id uuid, target_type text, target_id uuid, reason text, reported_at timestamptz, target_body text, target_status text, author_name text, snapshot text)
language sql stable security definer set search_path = '' as $$
  select r.id, r.target_type, r.target_id, r.reason, r.created_at,
    case r.target_type when 'post' then p.body when 'comment' then c.body else m.body end,
    case r.target_type when 'post' then p.status when 'comment' then c.status else (case when m.id is null then 'dihapus' else 'tampil' end) end,
    coalesce(pr.display_name, pr.username, 'Pengguna'), r.snapshot
  from public.community_reports r
  left join public.community_posts p on r.target_type = 'post' and p.id = r.target_id
  left join public.community_comments c on r.target_type = 'comment' and c.id = r.target_id
  left join public.chat_messages m on r.target_type = 'chat' and m.id = r.target_id
  left join public.profiles pr on pr.id = coalesce(p.author_id, c.author_id, m.author_id)
  where (select private.is_staff()) and r.status = 'open'
  order by r.created_at limit 100;
$$;
revoke all on function public.admin_community_reports_v2() from public, anon;
grant execute on function public.admin_community_reports_v2() to authenticated;
