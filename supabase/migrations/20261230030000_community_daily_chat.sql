-- Chat harian komunitas: semua pesan dihapus otomatis setiap 00:00 WIB (17:00 UTC). Tidak mengubah tabel lain.
create table if not exists public.chat_messages (
  id uuid primary key default gen_random_uuid(),
  author_id uuid not null default auth.uid() references auth.users(id) on delete cascade,
  body text not null check (char_length(btrim(body)) between 1 and 300),
  created_at timestamptz not null default now()
);
create index if not exists chat_messages_created_idx on public.chat_messages (created_at desc);
alter table public.chat_messages enable row level security;

grant select on public.chat_messages to anon, authenticated;
grant insert (body) on public.chat_messages to authenticated;
grant delete on public.chat_messages to authenticated;

create policy chat_select_anon on public.chat_messages for select to anon using (true);
create policy chat_select_auth on public.chat_messages for select to authenticated using (true);
create policy chat_insert on public.chat_messages for insert to authenticated with check (author_id = (select auth.uid()));
create policy chat_delete_admin on public.chat_messages for delete to authenticated using ((select private.is_admin()));

-- batas kirim: 8 pesan / menit per pengguna (admin dikecualikan)
create or replace function private.chat_rate_limit() returns trigger language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  select count(*) into n from public.chat_messages where author_id = new.author_id and created_at > now() - interval '1 minute';
  if n >= 8 and not (select private.is_admin()) then raise exception 'Terlalu cepat. Tunggu sebentar.' using errcode = 'P0001'; end if;
  return new;
end $$;
create trigger chat_rate before insert on public.chat_messages for each row execute function private.chat_rate_limit();

-- pesan hari ini (WIB) saja, urut naik
create or replace function public.chat_recent(p_limit integer default 100)
returns table (id uuid, author_name text, author_title text, author_verified boolean, body text, created_at timestamptz, mine boolean)
language sql stable security invoker set search_path = '' as $$
  select * from (
    select m.id, coalesce(pr.display_name, pr.username, 'Pengguna'), pr.title, coalesce(pr.verified, false), m.body, m.created_at,
           m.author_id = (select auth.uid())
    from public.chat_messages m left join public.profiles pr on pr.id = m.author_id
    where m.created_at >= (date_trunc('day', now() at time zone 'Asia/Jakarta') at time zone 'Asia/Jakarta')
    order by m.created_at desc limit least(greatest(p_limit, 1), 200)
  ) t order by t.created_at asc
$$;
grant execute on function public.chat_recent(integer) to anon, authenticated;

create or replace function private.chat_daily_reset() returns integer language plpgsql security definer set search_path = '' as $$
declare n integer;
begin
  delete from public.chat_messages where true;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function private.chat_daily_reset() from public, anon, authenticated;

select cron.schedule('chat-daily-reset', '0 17 * * *', $$select private.chat_daily_reset()$$);
