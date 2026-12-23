-- Phase 6C (temuan data nyata): GAPEKA Jawa berisi ribuan perhentian "Ls" (dilewati) tanpa jam. Validator lama menolak seluruh dataset.
-- ADITIF: hanya CREATE OR REPLACE validate_gapeka_version (aturan waktu perhentian tengah dilonggarkan; awal/akhir tetap wajib; urutan tetap diperiksa).

create or replace function public.validate_gapeka_version(p_version uuid)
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

  -- waktu: perhentian awal wajib berangkat, akhir wajib tiba. Perhentian TENGAH boleh tanpa waktu sama sekali (kolom "Ls"/dilewati pada
  -- DAFTAR WAKTU: sumber tidak memberi jam; jam TIDAK dikarang). Perhentian ber-waktu tidak boleh mundur terhadap perhentian ber-waktu sebelumnya.
  insert into public.gapeka_validation_errors (version_id, phase, severity, code, trip_id, message)
  select distinct p_version, 'validate', 'error', 'TIME_ORDER', q.trip_id,
         format('KA %s: waktu tidak berurutan/hilang pada perhentian ke-%s.', q.train_number, q.seq)
  from (
    select t.id as trip_id, t.train_number, s.seq,
           s.arrival_s, s.departure_s,
           max(coalesce(s.departure_s, s.arrival_s)) over (partition by s.trip_id order by s.seq rows between unbounded preceding and 1 preceding) as prev_t,
           first_value(s.seq) over (partition by s.trip_id order by s.seq) as first_seq,
           last_value(s.seq) over (partition by s.trip_id order by s.seq rows between unbounded preceding and unbounded following) as last_seq
    from public.gapeka_trips t join public.gapeka_trip_stops s on s.trip_id = t.id
    where t.version_id = p_version
  ) q
  where (q.seq = q.first_seq and q.departure_s is null)
     or (q.seq = q.last_seq and q.arrival_s is null)
     or (q.arrival_s is not null and q.departure_s is not null and q.departure_s < q.arrival_s)
     or (q.prev_t is not null and coalesce(q.arrival_s, q.departure_s) < q.prev_t);

  -- peringatan: perhentian tengah tanpa waktu di sumber (dilewati; tidak ikut jadwal)
  insert into public.gapeka_validation_errors (version_id, phase, severity, code, trip_id, message)
  select p_version, 'validate', 'warning', 'PASS_STOP_NO_TIME', t.id,
         format('KA %s: %s perhentian tengah tanpa waktu di sumber (dilewati).', t.train_number, count(*))
  from public.gapeka_trips t join public.gapeka_trip_stops s on s.trip_id = t.id
  where t.version_id = p_version and s.arrival_s is null and s.departure_s is null
  group by t.id, t.train_number;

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
