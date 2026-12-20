-- Phase 5a: inti GAPEKA — dataset berversi, jadwal perjalanan, validasi, aktivasi atomik + rollback.
-- Tabel pipeline PDF (import_batches/files/extraction_jobs/extracted_records) menyusul di Phase 5b
-- setelah contoh PDF asli tersedia; hasil parser kelak masuk lewat fungsi impor yang sama.
-- GAPEKA adalah data jadwal, bukan GPS. Semua perjalanan menunjuk ke Station ID RailHub, bukan teks nama.

create sequence private.gapeka_version_seq;

create table public.gapeka_dataset_versions (
  id uuid primary key default gen_random_uuid(),
  public_id text not null unique default private.next_public_id('GPK', 'private.gapeka_version_seq'),
  name text not null check (char_length(name) between 2 and 120),
  gapeka_label text check (char_length(gapeka_label) <= 60),          -- mis. "GAPEKA 2025"
  update_mode text not null default 'full' check (update_mode in ('full', 'partial')),
  base_version_id uuid references public.gapeka_dataset_versions (id) on delete set null,
  effective_from date not null,
  effective_until date,
  status text not null default 'draft' check (status in ('draft', 'validated', 'active', 'archived')),
  notes text check (char_length(notes) <= 4000),
  created_by uuid default auth.uid() references auth.users (id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  validated_at timestamptz,
  activated_at timestamptz,
  constraint gapeka_versions_dates check (effective_until is null or effective_until >= effective_from)
);
create index gapeka_versions_base_idx on public.gapeka_dataset_versions (base_version_id);
create index gapeka_versions_created_by_idx on public.gapeka_dataset_versions (created_by);

create table public.gapeka_coverage_manifest (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.gapeka_dataset_versions (id) on delete cascade,
  scope_type text not null check (scope_type in ('region', 'category')),
  scope_value text not null check (char_length(scope_value) between 1 and 80),
  required boolean not null default true,
  unique (version_id, scope_type, scope_value)
);

create table public.gapeka_trips (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.gapeka_dataset_versions (id) on delete cascade,
  train_number text not null check (char_length(train_number) between 1 and 20),
  train_name text check (char_length(train_name) <= 120),
  service_type text check (char_length(service_type) <= 80),
  category text check (char_length(category) <= 80),
  region text check (char_length(region) <= 80),
  operating_days smallint not null default 127 check (operating_days between 1 and 127), -- bit: Sen=1 … Min=64
  valid_from date,
  valid_until date,
  source_ref text check (char_length(source_ref) <= 300),
  constraint gapeka_trips_validity check (valid_until is null or valid_from is null or valid_until >= valid_from)
);
create index gapeka_trips_version_number_idx on public.gapeka_trips (version_id, train_number);

create table public.gapeka_trip_stops (
  trip_id uuid not null references public.gapeka_trips (id) on delete cascade,
  seq smallint not null check (seq between 1 and 200),
  station_id uuid not null references public.railway_stations (id) on delete restrict,
  arrival_s integer check (arrival_s between 0 and 172799),    -- detik sejak 00:00 hari layanan (boleh >86399 = lewat tengah malam)
  departure_s integer check (departure_s between 0 and 172799),
  primary key (trip_id, seq)
);
create index gapeka_trip_stops_station_idx on public.gapeka_trip_stops (station_id);

create table public.gapeka_validation_errors (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.gapeka_dataset_versions (id) on delete cascade,
  phase text not null check (phase in ('import', 'validate')),
  severity text not null check (severity in ('error', 'warning')),
  code text not null,
  trip_id uuid references public.gapeka_trips (id) on delete cascade,
  message text not null,
  created_at timestamptz not null default now()
);
create index gapeka_validation_version_idx on public.gapeka_validation_errors (version_id, phase);
create index gapeka_validation_trip_idx on public.gapeka_validation_errors (trip_id);

create table public.gapeka_active_dataset (
  singleton boolean primary key default true check (singleton),
  version_id uuid not null references public.gapeka_dataset_versions (id) on delete restrict,
  activated_by uuid default auth.uid() references auth.users (id) on delete set null,
  activated_at timestamptz not null default now()
);
create index gapeka_active_version_idx on public.gapeka_active_dataset (version_id);
create index gapeka_active_by_idx on public.gapeka_active_dataset (activated_by);

create table public.gapeka_activation_logs (
  id uuid primary key default gen_random_uuid(),
  version_id uuid not null references public.gapeka_dataset_versions (id) on delete cascade,
  previous_version_id uuid references public.gapeka_dataset_versions (id) on delete set null,
  action text not null check (action in ('activate', 'rollback')),
  note text check (char_length(note) <= 1000),
  performed_by uuid default auth.uid() references auth.users (id) on delete set null,
  performed_at timestamptz not null default now()
);
create index gapeka_logs_version_idx on public.gapeka_activation_logs (version_id);
create index gapeka_logs_prev_idx on public.gapeka_activation_logs (previous_version_id);
create index gapeka_logs_by_idx on public.gapeka_activation_logs (performed_by);

-- ---------------------------------------------------------------------------
-- Pembantu
-- ---------------------------------------------------------------------------
create function private.is_active_gapeka(p_version uuid) returns boolean
language sql stable security definer set search_path = '' as $$
  select exists (select 1 from public.gapeka_active_dataset a where a.version_id = p_version);
$$;
revoke all on function private.is_active_gapeka(uuid) from public;
grant execute on function private.is_active_gapeka(uuid) to anon, authenticated;

-- Perjalanan masuk cakupan bila region (jika ada cakupan region) dan kategori (jika ada cakupan kategori) cocok.
create function private.trip_in_scope(p_version uuid, p_region text, p_category text) returns boolean
language sql stable set search_path = '' as $$
  select
    (not exists (select 1 from public.gapeka_coverage_manifest m where m.version_id = p_version and m.scope_type = 'region')
      or exists (select 1 from public.gapeka_coverage_manifest m where m.version_id = p_version and m.scope_type = 'region' and m.scope_value = p_region))
    and
    (not exists (select 1 from public.gapeka_coverage_manifest m where m.version_id = p_version and m.scope_type = 'category')
      or exists (select 1 from public.gapeka_coverage_manifest m where m.version_id = p_version and m.scope_type = 'category' and m.scope_value = p_category));
$$;

-- Versi aktif/arsip tidak boleh diubah isinya; perubahan jadwal mengembalikan 'validated' ke 'draft'.
create function private.guard_gapeka_trips() returns trigger
language plpgsql set search_path = '' as $$
declare v uuid; st text;
begin
  v := coalesce(new.version_id, old.version_id);
  select status into st from public.gapeka_dataset_versions where id = v;
  if st in ('active', 'archived') then
    raise exception 'Versi GAPEKA % tidak dapat diubah (status %)', v, st using errcode = 'P0001';
  end if;
  if st = 'validated' then
    update public.gapeka_dataset_versions set status = 'draft', validated_at = null where id = v;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger gapeka_trips_guard before insert or update or delete on public.gapeka_trips
  for each row execute function private.guard_gapeka_trips();

create function private.guard_gapeka_stops() returns trigger
language plpgsql set search_path = '' as $$
declare t uuid; v uuid; st text;
begin
  t := coalesce(new.trip_id, old.trip_id);
  select version_id into v from public.gapeka_trips where id = t;
  if v is null then return coalesce(new, old); end if;  -- perjalanan sedang dihapus (cascade)
  select status into st from public.gapeka_dataset_versions where id = v;
  if st in ('active', 'archived') then
    raise exception 'Versi GAPEKA % tidak dapat diubah (status %)', v, st using errcode = 'P0001';
  end if;
  if st = 'validated' then
    update public.gapeka_dataset_versions set status = 'draft', validated_at = null where id = v;
  end if;
  return coalesce(new, old);
end;
$$;
create trigger gapeka_stops_guard before insert or update or delete on public.gapeka_trip_stops
  for each row execute function private.guard_gapeka_stops();

create function private.guard_gapeka_version_delete() returns trigger
language plpgsql set search_path = '' as $$
begin
  if old.status <> 'draft' then
    raise exception 'Hanya versi draft yang boleh dihapus' using errcode = 'P0001';
  end if;
  return old;
end;
$$;
create trigger gapeka_versions_guard_delete before delete on public.gapeka_dataset_versions
  for each row execute function private.guard_gapeka_version_delete();
create trigger gapeka_versions_updated before update on public.gapeka_dataset_versions
  for each row execute function private.set_updated_at();

-- ---------------------------------------------------------------------------
-- RLS
-- ---------------------------------------------------------------------------
alter table public.gapeka_dataset_versions enable row level security;
alter table public.gapeka_coverage_manifest enable row level security;
alter table public.gapeka_trips enable row level security;
alter table public.gapeka_trip_stops enable row level security;
alter table public.gapeka_validation_errors enable row level security;
alter table public.gapeka_active_dataset enable row level security;
alter table public.gapeka_activation_logs enable row level security;

do $$
declare t text;
begin
  foreach t in array array['gapeka_dataset_versions','gapeka_coverage_manifest','gapeka_trips','gapeka_trip_stops',
                           'gapeka_validation_errors','gapeka_active_dataset','gapeka_activation_logs']
  loop
    execute format('revoke all on public.%I from anon, authenticated', t);
  end loop;
end $$;

-- Publik: hanya dataset AKTIF (metadata, perjalanan, perhentian) + penunjuk aktif.
grant select on public.gapeka_dataset_versions, public.gapeka_trips, public.gapeka_trip_stops, public.gapeka_active_dataset to anon, authenticated;
grant select on public.gapeka_coverage_manifest, public.gapeka_validation_errors, public.gapeka_activation_logs to authenticated;
grant insert, update, delete on public.gapeka_dataset_versions, public.gapeka_coverage_manifest, public.gapeka_trips,
  public.gapeka_trip_stops, public.gapeka_validation_errors, public.gapeka_activation_logs to authenticated;
grant insert, update on public.gapeka_active_dataset to authenticated;

create policy gapeka_versions_select on public.gapeka_dataset_versions for select to anon, authenticated
  using (status = 'active' or (select private.is_admin()));
create policy gapeka_trips_select on public.gapeka_trips for select to anon, authenticated
  using ((select private.is_active_gapeka(version_id)) or (select private.is_admin()));
create policy gapeka_stops_select on public.gapeka_trip_stops for select to anon, authenticated
  using ((select private.is_admin()) or exists (
    select 1 from public.gapeka_trips t where t.id = trip_id and (select private.is_active_gapeka(t.version_id))));
create policy gapeka_active_select on public.gapeka_active_dataset for select to anon, authenticated using (true);
create policy gapeka_manifest_select on public.gapeka_coverage_manifest for select to authenticated using ((select private.is_admin()));
create policy gapeka_errors_select on public.gapeka_validation_errors for select to authenticated using ((select private.is_admin()));
create policy gapeka_logs_select on public.gapeka_activation_logs for select to authenticated using ((select private.is_admin()));

do $$
declare t text;
begin
  foreach t in array array['gapeka_dataset_versions','gapeka_coverage_manifest','gapeka_trips','gapeka_trip_stops','gapeka_validation_errors','gapeka_activation_logs']
  loop
    execute format('create policy %I on public.%I for insert to authenticated with check ((select private.is_admin()))', t || '_ins', t);
    execute format('create policy %I on public.%I for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()))', t || '_upd', t);
    execute format('create policy %I on public.%I for delete to authenticated using ((select private.is_admin()))', t || '_del', t);
  end loop;
end $$;
create policy gapeka_active_ins on public.gapeka_active_dataset for insert to authenticated with check ((select private.is_admin()));
create policy gapeka_active_upd on public.gapeka_active_dataset for update to authenticated using ((select private.is_admin())) with check ((select private.is_admin()));

-- ---------------------------------------------------------------------------
-- Fungsi
-- ---------------------------------------------------------------------------

-- Membuat versi draft + manifest cakupan. Mode partial: menyalin perjalanan versi aktif yang DI LUAR cakupan.
-- p_meta: {name, gapeka_label, update_mode, effective_from, effective_until, notes}
-- p_coverage: [{"type":"region","value":"Daop 1","required":true}]
create function public.create_gapeka_version(p_meta jsonb, p_coverage jsonb)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare
  v public.gapeka_dataset_versions;
  base uuid;
  copied int := 0;
  r record;
  new_trip uuid;
begin
  if jsonb_typeof(p_coverage) is distinct from 'array' or jsonb_array_length(p_coverage) = 0 then
    raise exception 'Coverage Manifest wajib diisi';
  end if;
  if (p_meta ->> 'update_mode') = 'partial' then
    select version_id into base from public.gapeka_active_dataset;
    if base is null then raise exception 'Pembaruan parsial membutuhkan dataset aktif sebagai dasar'; end if;
  end if;

  insert into public.gapeka_dataset_versions (name, gapeka_label, update_mode, base_version_id, effective_from, effective_until, notes)
  values (p_meta ->> 'name', p_meta ->> 'gapeka_label', coalesce(p_meta ->> 'update_mode', 'full'), base,
          (p_meta ->> 'effective_from')::date, nullif(p_meta ->> 'effective_until', '')::date, p_meta ->> 'notes')
  returning * into v;

  insert into public.gapeka_coverage_manifest (version_id, scope_type, scope_value, required)
  select v.id, x ->> 'type', x ->> 'value', coalesce((x ->> 'required')::boolean, true)
  from jsonb_array_elements(p_coverage) as t(x);

  if base is not null then
    for r in select * from public.gapeka_trips t
             where t.version_id = base and not private.trip_in_scope(v.id, t.region, t.category)
    loop
      insert into public.gapeka_trips (version_id, train_number, train_name, service_type, category, region, operating_days, valid_from, valid_until, source_ref)
      values (v.id, r.train_number, r.train_name, r.service_type, r.category, r.region, r.operating_days, r.valid_from, r.valid_until, r.source_ref)
      returning id into new_trip;
      insert into public.gapeka_trip_stops (trip_id, seq, station_id, arrival_s, departure_s)
      select new_trip, s.seq, s.station_id, s.arrival_s, s.departure_s from public.gapeka_trip_stops s where s.trip_id = r.id;
      copied := copied + 1;
    end loop;
  end if;
  return jsonb_build_object('id', v.id, 'public_id', v.public_id, 'copied_trips', copied);
end;
$$;

-- Menambah perjalanan + perhentian ke versi draft.
-- p_trips: [{train_number, train_name, service_type, category, region, operating_days, valid_from, valid_until, source_ref,
--            stops:[{station_id, arrival_s, departure_s}]}]
create function public.import_gapeka_trips(p_version uuid, p_trips jsonb)
returns int
language plpgsql
security invoker
set search_path = ''
as $$
declare x jsonb; tid uuid; n int := 0;
begin
  if jsonb_typeof(p_trips) is distinct from 'array' then raise exception 'p_trips harus array'; end if;
  if jsonb_array_length(p_trips) > 200 then raise exception 'Maksimal 200 perjalanan per panggilan'; end if;
  for x in select * from jsonb_array_elements(p_trips) loop
    insert into public.gapeka_trips (version_id, train_number, train_name, service_type, category, region, operating_days, valid_from, valid_until, source_ref)
    values (p_version, x ->> 'train_number', x ->> 'train_name', x ->> 'service_type', x ->> 'category', x ->> 'region',
            coalesce((x ->> 'operating_days')::smallint, 127), nullif(x ->> 'valid_from', '')::date, nullif(x ->> 'valid_until', '')::date, x ->> 'source_ref')
    returning id into tid;
    insert into public.gapeka_trip_stops (trip_id, seq, station_id, arrival_s, departure_s)
    select tid, (s.ord)::smallint, (s.v ->> 'station_id')::uuid, (s.v ->> 'arrival_s')::int, (s.v ->> 'departure_s')::int
    from jsonb_array_elements(x -> 'stops') with ordinality as s(v, ord);
    n := n + 1;
  end loop;
  return n;
end;
$$;

create function public.validate_gapeka_version(p_version uuid)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v public.gapeka_dataset_versions; e int; w int;
begin
  select * into v from public.gapeka_dataset_versions where id = p_version;
  if not found then raise exception 'Versi tidak ditemukan' using errcode = 'P0002'; end if;
  if v.status in ('active', 'archived') then raise exception 'Versi % sudah % dan tidak divalidasi ulang', v.public_id, v.status; end if;

  delete from public.gapeka_validation_errors where version_id = p_version and phase = 'validate';

  if not exists (select 1 from public.gapeka_coverage_manifest where version_id = p_version) then
    insert into public.gapeka_validation_errors (version_id, phase, severity, code, message)
    values (p_version, 'validate', 'error', 'MANIFEST_MISSING', 'Coverage Manifest wajib ada.');
  end if;
  if exists (select 1 from public.gapeka_validation_errors where version_id = p_version and phase = 'import' and severity = 'error') then
    insert into public.gapeka_validation_errors (version_id, phase, severity, code, message)
    values (p_version, 'validate', 'error', 'IMPORT_ERRORS', 'Ada kesalahan saat impor (mis. stasiun tidak teridentifikasi); impor ulang setelah diperbaiki.');
  end if;
  if not exists (select 1 from public.gapeka_trips where version_id = p_version) then
    insert into public.gapeka_validation_errors (version_id, phase, severity, code, message)
    values (p_version, 'validate', 'error', 'NO_TRIPS', 'Dataset tidak berisi perjalanan.');
  end if;

  -- perjalanan < 2 perhentian
  insert into public.gapeka_validation_errors (version_id, phase, severity, code, trip_id, message)
  select p_version, 'validate', 'error', 'TRIP_TOO_SHORT', t.id, format('KA %s: kurang dari 2 perhentian.', t.train_number)
  from public.gapeka_trips t
  where t.version_id = p_version and (select count(*) from public.gapeka_trip_stops s where s.trip_id = t.id) < 2;

  -- waktu: pemberhentian awal wajib berangkat, akhir wajib tiba, tengah wajib punya waktu; urutan tidak boleh mundur
  insert into public.gapeka_validation_errors (version_id, phase, severity, code, trip_id, message)
  select distinct p_version, 'validate', 'error', 'TIME_ORDER', q.trip_id,
         format('KA %s: waktu tidak berurutan/hilang pada perhentian ke-%s.', q.train_number, q.seq)
  from (
    select t.id as trip_id, t.train_number, s.seq,
           s.arrival_s, s.departure_s,
           lag(coalesce(s.departure_s, s.arrival_s)) over (partition by s.trip_id order by s.seq) as prev_t,
           first_value(s.seq) over (partition by s.trip_id order by s.seq) as first_seq,
           last_value(s.seq) over (partition by s.trip_id order by s.seq rows between unbounded preceding and unbounded following) as last_seq
    from public.gapeka_trips t join public.gapeka_trip_stops s on s.trip_id = t.id
    where t.version_id = p_version
  ) q
  where (q.arrival_s is null and q.departure_s is null)
     or (q.seq = q.first_seq and q.departure_s is null)
     or (q.seq = q.last_seq and q.arrival_s is null)
     or (q.arrival_s is not null and q.departure_s is not null and q.departure_s < q.arrival_s)
     or (q.prev_t is not null and coalesce(q.arrival_s, q.departure_s) < q.prev_t);

  -- nomor KA ganda yang tumpang tindih hari operasi dan masa berlaku
  insert into public.gapeka_validation_errors (version_id, phase, severity, code, trip_id, message)
  select p_version, 'validate', 'error', 'DUPLICATE_TRAIN', a.id,
         format('KA %s muncul ganda dengan hari operasi/masa berlaku yang tumpang tindih.', a.train_number)
  from public.gapeka_trips a join public.gapeka_trips b
    on b.version_id = a.version_id and b.train_number = a.train_number and a.id < b.id
   and (a.operating_days & b.operating_days) <> 0
   and coalesce(a.valid_from, date '0001-01-01') <= coalesce(b.valid_until, date '9999-12-31')
   and coalesce(b.valid_from, date '0001-01-01') <= coalesce(a.valid_until, date '9999-12-31')
  where a.version_id = p_version;

  -- cakupan
  if v.update_mode = 'full' then
    insert into public.gapeka_validation_errors (version_id, phase, severity, code, message)
    select p_version, 'validate', 'error', 'COVERAGE_GAP', format('Cakupan wajib %s "%s" belum punya perjalanan.', m.scope_type, m.scope_value)
    from public.gapeka_coverage_manifest m
    where m.version_id = p_version and m.required
      and not exists (select 1 from public.gapeka_trips t where t.version_id = p_version
                      and ((m.scope_type = 'region' and t.region = m.scope_value) or (m.scope_type = 'category' and t.category = m.scope_value)));
  end if;

  -- peringatan: stasiun tanpa koordinat → rute belum dapat disimulasikan
  insert into public.gapeka_validation_errors (version_id, phase, severity, code, trip_id, message)
  select p_version, 'validate', 'warning', 'ROUTE_UNMAPPABLE', t.id,
         format('KA %s: %s perhentian belum punya koordinat (belum dapat disimulasikan).', t.train_number, count(*))
  from public.gapeka_trips t
  join public.gapeka_trip_stops s on s.trip_id = t.id
  join public.railway_stations st on st.id = s.station_id and st.geom is null
  where t.version_id = p_version
  group by t.id, t.train_number;

  select count(*) filter (where severity = 'error'), count(*) filter (where severity = 'warning')
  into e, w from public.gapeka_validation_errors where version_id = p_version;

  update public.gapeka_dataset_versions
  set status = case when e = 0 then 'validated' else 'draft' end,
      validated_at = case when e = 0 then now() else null end
  where id = p_version;

  return jsonb_build_object('errors', e, 'warnings', w, 'status', case when e = 0 then 'validated' else 'draft' end);
end;
$$;

-- Aktivasi atomik: satu penunjuk, satu transaksi. Dipakai juga untuk rollback ke versi arsip yang pernah tervalidasi.
create function public.activate_gapeka_version(p_version uuid, p_note text default null)
returns jsonb
language plpgsql
security invoker
set search_path = ''
as $$
declare v public.gapeka_dataset_versions; prev uuid; act text;
begin
  select * into v from public.gapeka_dataset_versions where id = p_version for update;
  if not found then raise exception 'Versi tidak ditemukan' using errcode = 'P0002'; end if;
  if v.status not in ('validated', 'archived') then
    raise exception 'Versi % berstatus % — hanya versi tervalidasi (atau arsip untuk rollback) yang dapat diaktifkan', v.public_id, v.status;
  end if;
  if exists (select 1 from public.gapeka_validation_errors where version_id = p_version and severity = 'error') then
    raise exception 'Versi % masih memiliki kesalahan validasi', v.public_id;
  end if;

  select version_id into prev from public.gapeka_active_dataset for update;
  act := case when v.status = 'archived' then 'rollback' else 'activate' end;

  if prev is not null then
    update public.gapeka_dataset_versions set status = 'archived' where id = prev;
  end if;
  update public.gapeka_dataset_versions set status = 'active', activated_at = now() where id = p_version;
  insert into public.gapeka_active_dataset (singleton, version_id, activated_by, activated_at)
  values (true, p_version, auth.uid(), now())
  on conflict (singleton) do update set version_id = excluded.version_id, activated_by = excluded.activated_by, activated_at = excluded.activated_at;
  insert into public.gapeka_activation_logs (version_id, previous_version_id, action, note)
  values (p_version, prev, act, p_note);

  return jsonb_build_object('active', v.public_id, 'previous', prev, 'action', act);
end;
$$;

revoke all on function public.create_gapeka_version(jsonb, jsonb), public.import_gapeka_trips(uuid, jsonb),
  public.validate_gapeka_version(uuid), public.activate_gapeka_version(uuid, text) from public, anon;
grant execute on function public.create_gapeka_version(jsonb, jsonb), public.import_gapeka_trips(uuid, jsonb),
  public.validate_gapeka_version(uuid), public.activate_gapeka_version(uuid, text) to authenticated;
