-- Phase 7.1 — Sensus: skema inti + RLS. ADITIF (tanpa DROP/ALTER destruktif).
-- Pengajuan komunitas TIDAK menulis ke tabel entitas; hanya Admin (RPC penerimaan, tahap 7.4) yang menulis entitas.
-- Keputusan pengguna: kirim & menilai = semua pengguna login; seri = kolom `class` (tanpa railway_series/trainsets);
-- nama kontributor tampil publik; foto: Supabase Storage (tahap 7.6); AI: NVIDIA NIM (tahap 7.7).

create type public.sensus_module as enum
  ('locomotive', 'passenger', 'dining', 'generator', 'baggage', 'freight', 'inspection_special', 'trainset', 'formation', 'livery');
create type public.sensus_action as enum ('create_entity', 'update_entity', 'add_evidence');
create type public.sensus_status as enum ('draft', 'submitted', 'needs_info', 'accepted', 'rejected', 'merged', 'withdrawn');
create type public.sensus_verdict as enum ('correct', 'incorrect', 'additional');
create type public.sensus_report_status as enum ('open', 'actioned', 'dismissed');

create sequence private.sensus_seq;

-- Kolom aditif pada entitas (nullable). Penggabungan = arsip + merged_into, bukan hapus.
alter table public.locomotives add column operator text check (char_length(operator) <= 120);
alter table public.rolling_stock_units add column operator text check (char_length(operator) <= 120);
alter table public.locomotives add column archived_at timestamptz, add column merged_into uuid references public.locomotives (id);
alter table public.rolling_stock_units add column archived_at timestamptz, add column merged_into uuid references public.rolling_stock_units (id);
alter table public.liveries add column archived_at timestamptz, add column merged_into uuid references public.liveries (id);
alter table public.train_formations add column archived_at timestamptz, add column merged_into uuid references public.train_formations (id);

-- ---------------------------------------------------------------------------
create table public.sensus_submissions (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('SNS', 'private.sensus_seq'),
  module public.sensus_module not null,
  action public.sensus_action not null default 'create_entity',
  target_entity_type text check (target_entity_type in ('locomotive', 'rolling_stock', 'livery', 'formation')),
  target_entity_id uuid,
  payload jsonb not null check (jsonb_typeof(payload) = 'object' and octet_length(payload::text) <= 16000),
  unknown_fields text[] not null default '{}' check (cardinality(unknown_fields) <= 40),
  observed_on date check (observed_on <= current_date + 1),
  observed_location text check (char_length(observed_location) <= 200),
  source_reference text not null check (char_length(source_reference) between 2 and 500),
  evidence_note text check (char_length(evidence_note) <= 2000),
  status public.sensus_status not null default 'draft',
  submitted_by uuid default auth.uid() references auth.users (id) on delete set null,
  contributor_name text check (char_length(contributor_name) <= 80),
  idempotency_key text not null check (char_length(idempotency_key) between 8 and 100),
  content_hash text not null default '',
  resulting_entity_type text check (resulting_entity_type in ('locomotive', 'rolling_stock', 'livery', 'formation')),
  resulting_entity_id uuid,
  review_message text check (char_length(review_message) <= 1000),
  reviewed_by uuid references auth.users (id) on delete set null,
  reviewed_at timestamptz,
  submitted_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sensus_target_needed check (action = 'create_entity' or (target_entity_type is not null and target_entity_id is not null)),
  constraint sensus_done_needs_entity check (status not in ('accepted', 'merged') or action = 'add_evidence' or resulting_entity_id is not null),
  constraint sensus_message_needed check (status not in ('rejected', 'needs_info') or char_length(btrim(coalesce(review_message, ''))) >= 3)
);
create unique index sensus_idem_key on public.sensus_submissions (submitted_by, idempotency_key);
create unique index sensus_content_key on public.sensus_submissions (submitted_by, content_hash)
  where status in ('draft', 'submitted', 'needs_info', 'accepted');
create index sensus_queue_idx on public.sensus_submissions (status, created_at desc);
create index sensus_module_idx on public.sensus_submissions (module, status);
create index sensus_owner_idx on public.sensus_submissions (submitted_by, created_at desc);
create index sensus_target_idx on public.sensus_submissions (target_entity_type, target_entity_id);

create table public.sensus_events (
  id bigint generated always as identity primary key,
  submission_id uuid not null references public.sensus_submissions (id) on delete cascade,
  actor_id uuid references auth.users (id) on delete set null,
  event text not null,
  from_status public.sensus_status,
  to_status public.sensus_status,
  meta jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now()
);
create index sensus_events_sub_idx on public.sensus_events (submission_id, created_at);
create index sensus_events_actor_idx on public.sensus_events (actor_id);

create table public.sensus_assessments (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.sensus_submissions (id) on delete cascade,
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  verdict public.sensus_verdict not null,
  comment text check (char_length(comment) <= 1000),
  additional jsonb check (additional is null or (jsonb_typeof(additional) = 'object' and octet_length(additional::text) <= 4000)),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint sensus_assess_one unique (submission_id, user_id),
  constraint sensus_assess_additional_needs_data check (verdict <> 'additional' or additional is not null or char_length(btrim(coalesce(comment, ''))) >= 3),
  constraint sensus_assess_incorrect_needs_comment check (verdict <> 'incorrect' or char_length(btrim(coalesce(comment, ''))) >= 3)
);
create index sensus_assess_user_idx on public.sensus_assessments (user_id, created_at desc);

create table public.sensus_reports (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.sensus_submissions (id) on delete cascade,
  assessment_id uuid references public.sensus_assessments (id) on delete cascade,
  reporter_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  reason text not null check (char_length(reason) between 5 and 1000),
  status public.sensus_report_status not null default 'open',
  handled_by uuid references auth.users (id) on delete set null,
  handled_at timestamptz,
  created_at timestamptz not null default now(),
  target_key text generated always as (submission_id::text || ':' || coalesce(assessment_id::text, '')) stored,
  constraint sensus_report_once unique (reporter_id, target_key)
);
create index sensus_reports_status_idx on public.sensus_reports (status, created_at);
create index sensus_reports_sub_idx on public.sensus_reports (submission_id);
create index sensus_reports_assess_idx on public.sensus_reports (assessment_id);
create index sensus_reports_handler_idx on public.sensus_reports (handled_by);

create table public.sensus_duplicate_candidates (
  id uuid primary key default gen_random_uuid(),
  submission_id uuid not null references public.sensus_submissions (id) on delete cascade,
  entity_type text check (entity_type in ('locomotive', 'rolling_stock', 'livery', 'formation')),
  entity_id uuid,
  other_submission_id uuid references public.sensus_submissions (id) on delete cascade,
  score numeric(4, 3) not null check (score between 0 and 1),
  reasons text[] not null default '{}',
  method text not null check (method in ('exact_number', 'trgm', 'series_number', 'photo_hash', 'ai')),
  decision text not null default 'pending' check (decision in ('pending', 'same', 'different')),
  decided_by uuid references auth.users (id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now(),
  constraint sensus_dup_target check ((entity_id is not null and entity_type is not null) <> (other_submission_id is not null))
);
create index sensus_dup_sub_idx on public.sensus_duplicate_candidates (submission_id);
create index sensus_dup_other_idx on public.sensus_duplicate_candidates (other_submission_id);
create index sensus_dup_decider_idx on public.sensus_duplicate_candidates (decided_by);

create table public.entity_aliases (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('locomotive', 'rolling_stock', 'livery', 'formation')),
  entity_id uuid not null,
  alias_number text not null check (char_length(alias_number) between 2 and 120),
  number_normalized text generated always as (private.norm_number(alias_number)) stored,
  valid_from date,
  valid_until date,
  source_reference text not null check (char_length(source_reference) between 2 and 500),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  constraint alias_period_order check (valid_until is null or valid_from is null or valid_until >= valid_from),
  constraint alias_unique unique (entity_type, entity_id, number_normalized)
);
create index entity_aliases_number_idx on public.entity_aliases (number_normalized);
create index entity_aliases_creator_idx on public.entity_aliases (created_by);

create table public.entity_merges (
  id uuid primary key default gen_random_uuid(),
  entity_type text not null check (entity_type in ('locomotive', 'rolling_stock', 'livery', 'formation')),
  source_entity_id uuid not null,
  target_entity_id uuid not null,
  source_snapshot jsonb not null,
  reason text not null check (char_length(reason) between 5 and 1000),
  merged_by uuid default auth.uid() references auth.users (id) on delete set null,
  merged_at timestamptz not null default now(),
  constraint merge_distinct check (source_entity_id <> target_entity_id),
  constraint merge_once unique (entity_type, source_entity_id)
);
create index entity_merges_target_idx on public.entity_merges (entity_type, target_entity_id);
create index entity_merges_by_idx on public.entity_merges (merged_by);

-- ---------------------------------------------------------------------------
-- Penjaga pengajuan: transisi status, kolom terlindungi, kuota harian, hash isi.
-- ---------------------------------------------------------------------------
create function private.sensus_before_write()
returns trigger language plpgsql security invoker set search_path = '' as $$
declare
  v_admin boolean := (select private.is_admin());
  v_uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    new.submitted_by := coalesce(new.submitted_by, v_uid);
    if v_uid is null or new.submitted_by is distinct from v_uid then
      raise exception 'Pengajuan hanya atas nama akun sendiri' using errcode = '42501';
    end if;
    if new.status not in ('draft', 'submitted') then
      raise exception 'Pengajuan baru harus draft atau submitted' using errcode = '22023';
    end if;
    new.reviewed_by := null; new.reviewed_at := null; new.review_message := null;
    new.resulting_entity_type := null; new.resulting_entity_id := null;
    new.contributor_name := (select left(coalesce(p.display_name, 'Anonim'), 80) from public.profiles p where p.id = v_uid);
    if not v_admin and (select count(*) from public.sensus_submissions s
         where s.submitted_by = v_uid and s.created_at > now() - interval '24 hours') >= 30 then
      raise exception 'Batas 30 pengajuan per 24 jam tercapai' using errcode = '54000';
    end if;
    if new.status = 'submitted' then new.submitted_at := now(); end if;
  else
    if not v_admin then
      if old.submitted_by is distinct from v_uid then
        raise exception 'Bukan pengajuan Anda' using errcode = '42501';
      end if;
      if new.public_id is distinct from old.public_id or new.submitted_by is distinct from old.submitted_by
         or new.contributor_name is distinct from old.contributor_name or new.idempotency_key is distinct from old.idempotency_key
         or new.module is distinct from old.module or new.action is distinct from old.action
         or new.reviewed_by is distinct from old.reviewed_by or new.reviewed_at is distinct from old.reviewed_at
         or new.review_message is distinct from old.review_message
         or new.resulting_entity_id is distinct from old.resulting_entity_id
         or new.resulting_entity_type is distinct from old.resulting_entity_type
         or new.created_at is distinct from old.created_at then
        raise exception 'Kolom ini tidak dapat diubah oleh kontributor' using errcode = '42501';
      end if;
      if new.status is distinct from old.status and not (
           (old.status in ('draft', 'needs_info') and new.status = 'submitted')
        or (old.status in ('draft', 'needs_info', 'submitted') and new.status = 'withdrawn')) then
        raise exception 'Transisi status % -> % tidak diizinkan', old.status, new.status using errcode = '42501';
      end if;
      if old.status not in ('draft', 'needs_info') and (
           new.payload is distinct from old.payload or new.source_reference is distinct from old.source_reference
           or new.unknown_fields is distinct from old.unknown_fields or new.observed_on is distinct from old.observed_on
           or new.observed_location is distinct from old.observed_location or new.evidence_note is distinct from old.evidence_note
           or new.target_entity_id is distinct from old.target_entity_id or new.target_entity_type is distinct from old.target_entity_type) then
        raise exception 'Isi pengajuan terkunci setelah dikirim' using errcode = '42501';
      end if;
      if new.status = 'submitted' and old.status is distinct from 'submitted' then new.submitted_at := now(); end if;
    else
      if new.status is distinct from old.status and not (
           (old.status = 'submitted' and new.status in ('accepted', 'rejected', 'needs_info', 'merged'))
        or (old.status = 'needs_info' and new.status in ('rejected', 'withdrawn'))
        or (old.status in ('draft', 'needs_info') and new.status = 'submitted' and old.submitted_by = v_uid)) then
        raise exception 'Transisi status % -> % tidak diizinkan', old.status, new.status using errcode = '42501';
      end if;
      if new.status is distinct from old.status and new.status in ('accepted', 'rejected', 'needs_info', 'merged') then
        new.reviewed_by := v_uid; new.reviewed_at := now();
      end if;
      if new.status = 'submitted' and old.status is distinct from 'submitted' then new.submitted_at := now(); end if;
    end if;
  end if;
  new.content_hash := md5(new.module::text || '|' || new.action::text || '|' || coalesce(new.target_entity_id::text, '') || '|' || new.payload::text);
  new.updated_at := now();
  return new;
end;
$$;
revoke all on function private.sensus_before_write() from public, anon, authenticated;
create trigger sensus_submissions_guard before insert or update on public.sensus_submissions
  for each row execute function private.sensus_before_write();

-- Jejak peristiwa + audit admin (SECURITY DEFINER: penulis tunggal ke tabel append-only).
create function private.sensus_after_write()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    insert into public.sensus_events (submission_id, actor_id, event, to_status) values (new.id, v_uid, 'created', new.status);
  elsif new.status is distinct from old.status then
    insert into public.sensus_events (submission_id, actor_id, event, from_status, to_status, meta)
    values (new.id, v_uid, 'status_changed', old.status, new.status, jsonb_build_object('message', new.review_message));
    if v_uid is distinct from old.submitted_by or new.status in ('accepted', 'rejected', 'merged') then
      insert into public.audit_logs (actor_id, action, entity_type, entity_id, before_data, after_data)
      values (v_uid, 'sensus.' || new.status::text, 'sensus_submission', new.public_id,
              jsonb_build_object('status', old.status), jsonb_build_object('status', new.status, 'resulting', new.resulting_entity_id));
    end if;
  elsif new.payload is distinct from old.payload then
    insert into public.sensus_events (submission_id, actor_id, event) values (new.id, v_uid, 'edited');
  end if;
  return null;
end;
$$;
revoke all on function private.sensus_after_write() from public, anon, authenticated;
create trigger sensus_submissions_events after insert or update on public.sensus_submissions
  for each row execute function private.sensus_after_write();

-- Penjaga penilaian: hanya pengajuan diterima, bukan milik sendiri, kuota harian; riwayat ke events.
create function private.sensus_assess_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare
  v_uid uuid := (select auth.uid());
  s record;
begin
  if tg_op = 'INSERT' then
    select status, submitted_by into s from public.sensus_submissions where id = new.submission_id;
    if not found or s.status <> 'accepted' then
      raise exception 'Hanya pengajuan yang diterima dapat dinilai' using errcode = '22023';
    end if;
    if s.submitted_by is not distinct from new.user_id then
      raise exception 'Tidak boleh menilai pengajuan sendiri' using errcode = '42501';
    end if;
    if (select count(*) from public.sensus_assessments a where a.user_id = new.user_id and a.created_at > now() - interval '24 hours') >= 100 then
      raise exception 'Batas 100 penilaian per 24 jam tercapai' using errcode = '54000';
    end if;
    insert into public.sensus_events (submission_id, actor_id, event, meta)
    values (new.submission_id, v_uid, 'assessment_set', jsonb_build_object('verdict', new.verdict));
    return new;
  else
    if new.submission_id is distinct from old.submission_id or new.user_id is distinct from old.user_id then
      raise exception 'Penilaian tidak dapat dipindahkan' using errcode = '42501';
    end if;
    new.updated_at := now();
    insert into public.sensus_events (submission_id, actor_id, event, meta)
    values (new.submission_id, v_uid, 'assessment_changed', jsonb_build_object('from', old.verdict, 'to', new.verdict));
    return new;
  end if;
end;
$$;
revoke all on function private.sensus_assess_guard() from public, anon, authenticated;
create trigger sensus_assessments_guard before insert or update on public.sensus_assessments
  for each row execute function private.sensus_assess_guard();

create function private.sensus_report_guard()
returns trigger language plpgsql security definer set search_path = '' as $$
declare v_uid uuid := (select auth.uid());
begin
  if tg_op = 'INSERT' then
    if not exists (select 1 from public.sensus_submissions s where s.id = new.submission_id
                   and (s.status = 'accepted' or s.submitted_by = new.reporter_id)) then
      raise exception 'Pengajuan tidak ditemukan' using errcode = '22023';
    end if;
    if new.assessment_id is not null and not exists (select 1 from public.sensus_assessments a
                   where a.id = new.assessment_id and a.submission_id = new.submission_id) then
      raise exception 'Penilaian tidak cocok dengan pengajuan' using errcode = '22023';
    end if;
    if (select count(*) from public.sensus_reports r where r.reporter_id = new.reporter_id and r.created_at > now() - interval '24 hours') >= 20 then
      raise exception 'Batas 20 laporan per 24 jam tercapai' using errcode = '54000';
    end if;
    new.status := 'open'; new.handled_by := null; new.handled_at := null;
  else
    if new.status is distinct from old.status then
      new.handled_by := v_uid; new.handled_at := now();
    end if;
    if new.submission_id is distinct from old.submission_id or new.reporter_id is distinct from old.reporter_id
       or new.reason is distinct from old.reason or new.assessment_id is distinct from old.assessment_id then
      raise exception 'Isi laporan tidak dapat diubah' using errcode = '42501';
    end if;
  end if;
  return new;
end;
$$;
revoke all on function private.sensus_report_guard() from public, anon, authenticated;
create trigger sensus_reports_guard before insert or update on public.sensus_reports
  for each row execute function private.sensus_report_guard();

-- ---------------------------------------------------------------------------
-- RLS + hak akses (jelas per peran; anon hanya kolom publik pengajuan diterima)
-- ---------------------------------------------------------------------------
alter table public.sensus_submissions enable row level security;
alter table public.sensus_events enable row level security;
alter table public.sensus_assessments enable row level security;
alter table public.sensus_reports enable row level security;
alter table public.sensus_duplicate_candidates enable row level security;
alter table public.entity_aliases enable row level security;
alter table public.entity_merges enable row level security;

revoke all on public.sensus_submissions, public.sensus_events, public.sensus_assessments, public.sensus_reports,
  public.sensus_duplicate_candidates, public.entity_aliases, public.entity_merges from anon, authenticated;

-- sensus_submissions
grant select (id, public_id, module, action, target_entity_type, target_entity_id, payload, unknown_fields, observed_on,
  observed_location, source_reference, evidence_note, status, contributor_name, resulting_entity_type, resulting_entity_id,
  submitted_at, created_at, updated_at) on public.sensus_submissions to anon;
grant select, insert, update on public.sensus_submissions to authenticated;
create policy sensus_sub_select_public on public.sensus_submissions for select to anon using (status = 'accepted');
create policy sensus_sub_select_auth on public.sensus_submissions for select to authenticated
  using (status = 'accepted' or submitted_by = (select auth.uid()) or (select private.is_admin()));
create policy sensus_sub_insert on public.sensus_submissions for insert to authenticated
  with check (submitted_by = (select auth.uid()));
create policy sensus_sub_update on public.sensus_submissions for update to authenticated
  using (submitted_by = (select auth.uid()) or (select private.is_admin()))
  with check (submitted_by = (select auth.uid()) or (select private.is_admin()));

-- sensus_events: hanya baca (penulis = trigger)
grant select on public.sensus_events to authenticated;
create policy sensus_events_select on public.sensus_events for select to authenticated
  using (actor_id = (select auth.uid()) or (select private.is_admin()));

-- sensus_assessments
grant select, insert, update, delete on public.sensus_assessments to authenticated;
create policy sensus_assess_select on public.sensus_assessments for select to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));
create policy sensus_assess_insert on public.sensus_assessments for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy sensus_assess_update on public.sensus_assessments for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy sensus_assess_delete on public.sensus_assessments for delete to authenticated
  using (user_id = (select auth.uid()) or (select private.is_admin()));

-- sensus_reports
grant select, insert, update on public.sensus_reports to authenticated;
create policy sensus_reports_select on public.sensus_reports for select to authenticated
  using (reporter_id = (select auth.uid()) or (select private.is_admin()));
create policy sensus_reports_insert on public.sensus_reports for insert to authenticated
  with check (reporter_id = (select auth.uid()));
create policy sensus_reports_update_admin on public.sensus_reports for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- sensus_duplicate_candidates
grant select, insert, update on public.sensus_duplicate_candidates to authenticated;
create policy sensus_dup_select on public.sensus_duplicate_candidates for select to authenticated
  using ((select private.is_admin()) or exists (select 1 from public.sensus_submissions s
         where s.id = submission_id and s.submitted_by = (select auth.uid())));
create policy sensus_dup_insert_admin on public.sensus_duplicate_candidates for insert to authenticated
  with check ((select private.is_admin()));
create policy sensus_dup_update_admin on public.sensus_duplicate_candidates for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));

-- entity_aliases (publik baca; admin tulis)
grant select on public.entity_aliases to anon, authenticated;
grant insert, update, delete on public.entity_aliases to authenticated;
create policy entity_aliases_select on public.entity_aliases for select to anon, authenticated using (true);
create policy entity_aliases_insert on public.entity_aliases for insert to authenticated with check ((select private.is_admin()));
create policy entity_aliases_update on public.entity_aliases for update to authenticated
  using ((select private.is_admin())) with check ((select private.is_admin()));
create policy entity_aliases_delete on public.entity_aliases for delete to authenticated using ((select private.is_admin()));

-- entity_merges (admin saja; tidak ada update/delete)
grant select, insert on public.entity_merges to authenticated;
create policy entity_merges_select on public.entity_merges for select to authenticated using ((select private.is_admin()));
create policy entity_merges_insert on public.entity_merges for insert to authenticated with check ((select private.is_admin()));
