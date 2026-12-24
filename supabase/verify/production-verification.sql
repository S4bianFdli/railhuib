-- RailHub — verifikasi production (READ-ONLY: hanya SELECT). Jalankan di Supabase SQL Editor / MCP, bagian per bagian.
-- Hasil yang diharapkan ditulis di komentar; nilai "—" = tergantung data yang Anda unggah.

-- A. Master stasiun (v4.8: 1.070 baris; 784 berkoordinat jika Jetis/Kanigoro tidak ditahan, 783 bila ditahan)
select count(*) total, count(*) filter (where geom is not null) berkoordinat, count(*) filter (where geom is null) tanpa_koordinat,
       count(distinct code) kode_unik, count(*) filter (where code is null) tanpa_kode,
       count(*) filter (where verification_status='unverified') belum_terverifikasi
from public.railway_stations;
select status, count(*) from public.railway_stations group by 1 order by 2 desc;
-- koordinat di luar Indonesia / bernilai 0 (harus 0 baris)
select public_id, name from public.railway_stations where geom is not null and not (extensions.st_y(geom) between -11.5 and 6.5 and extensions.st_x(geom) between 94.5 and 141.5);
-- kode ganda (harus 0 baris; unik parsial di DB)
select code, count(*) from public.railway_stations where code is not null group by 1 having count(*)>1;
-- titik identik antar stasiun (periksa manual)
select extensions.st_astext(geom) titik, array_agg(public_id||' '||name) from public.railway_stations where geom is not null group by 1 having count(*)>1;
-- batch import & audit
select id, status, file_name, stats, created_at, completed_at from public.geographic_import_batches order by created_at desc;
select action, entity_type, entity_id, created_at from public.audit_logs order by created_at desc limit 20;

-- B. Jalur: staging & tabel aktif
select count(*) staging_rows, count(distinct osm_id) osm_unik, count(*) filter (where promoted_track_id is not null) dipromosikan from public.railway_track_staging;
select validation_status, routing_status, count(*) from public.railway_track_staging group by 1,2 order by 3 desc;
select batch_id, status, count(*) chunks, sum(received) received, sum(inserted) inserted, sum(updated) updated, sum(unchanged) unchanged, sum(rejected) rejected
from public.railway_track_import_chunks group by 1,2 order by 1;
select count(*) railway_tracks, count(*) filter (where is_routable) routable, count(*) filter (where verification_status is not null) bertanda_verifikasi from public.railway_tracks;
select network, infra_class, is_routable, count(*) from public.railway_tracks group by 1,2,3 order by 4 desc;
-- is_routable hanya boleh TRUE bila staging 'validated' (harus 0 baris)
select t.id from public.railway_tracks t join public.railway_track_staging s on s.id=t.staging_id where t.is_routable and s.routing_status <> 'validated';
-- OSM provenance hilang (harus 0 baris)
select id from public.railway_tracks where osm_way_ids is null or cardinality(osm_way_ids)=0;
-- geometri tidak valid / kosong (harus 0 baris)
select id from public.railway_tracks where geom is null or not extensions.st_isvalid(geom) or extensions.st_isempty(geom);
-- duplikat staging (source_id, osm_id) (harus 0 baris)
select source_id, osm_id, count(*) from public.railway_track_staging group by 1,2 having count(*)>1;
-- duplikat jalur aktif per staging_id (harus 0 baris)
select staging_id, count(*) from public.railway_tracks where staging_id is not null group by 1 having count(*)>1;

-- C. GAPEKA
select public_id, name, status, effective_from, effective_until, created_at, validated_at, activated_at from public.gapeka_dataset_versions order by created_at desc;
select v.public_id, v.status, count(t.id) perjalanan, count(distinct t.train_number) nomor_ka
from public.gapeka_dataset_versions v left join public.gapeka_trips t on t.version_id=v.id group by 1,2 order by 1;
select v.public_id aktif, a.activated_at, (select count(*) from public.gapeka_trips t where t.version_id=a.version_id) perjalanan
from public.gapeka_active_dataset a join public.gapeka_dataset_versions v on v.id=a.version_id;
select action, version_id, previous_version_id, performed_at, note from public.gapeka_activation_logs order by performed_at desc limit 20;
-- integritas: perhentian tanpa stasiun / tanpa perjalanan (harus 0 baris)
select s.trip_id, s.seq from public.gapeka_trip_stops s left join public.railway_stations st on st.id=s.station_id where st.id is null;
select s.trip_id from public.gapeka_trip_stops s left join public.gapeka_trips t on t.id=s.trip_id where t.id is null;
-- perjalanan <2 perhentian (harus 0), nomor KA ganda dalam satu versi (periksa)
select t.id, t.train_number from public.gapeka_trips t where (select count(*) from public.gapeka_trip_stops s where s.trip_id=t.id) < 2;
select version_id, train_number, count(*) from public.gapeka_trips group by 1,2 having count(*)>1 order by 3 desc limit 50;
-- hanya dataset aktif/tervalidasi yang boleh dipakai publik: versi aktif harus berstatus 'active' (harus 0 baris)
select v.public_id from public.gapeka_active_dataset a join public.gapeka_dataset_versions v on v.id=a.version_id where v.status <> 'active';

-- D. Pencocokan rute (pasangan stasiun dari dataset aktif)
select status, resolution, count(*) from public.railway_route_matches group by 1,2 order by 3 desc;
select count(*) filter (where stale) usang, count(*) filter (where review_status='rejected') ditolak, count(*) filter (where review_status='approved') disetujui from public.railway_route_matches;
-- pasangan leg (unik) dataset AKTIF: dicocokkan / usable / unresolved / perlu tinjauan / belum dicocokkan
select count(*) total_pasangan,
       count(*) filter (where match_id is null) belum_dicocokkan,
       count(*) filter (where usable) matched_usable,
       count(*) filter (where match_status='unmatched') unresolved,
       count(*) filter (where match_status='needs_review') needs_review,
       count(*) filter (where stale) usang
from (select distinct a, b, match_id, match_status, usable, stale
      from public.gapeka_trip_legs l join public.gapeka_trips t on t.id=l.trip_id
      where l.to_station_id is not null and t.version_id=(select version_id from public.gapeka_active_dataset)) p;
-- jumlah PERJALANAN dataset aktif yang seluruh leg-nya usable (animasi penuh) vs ada leg unresolved
select count(*) filter (where bad=0) perjalanan_rute_lengkap, count(*) filter (where bad>0) perjalanan_ada_unresolved
from (select l.trip_id, count(*) filter (where not coalesce(l.usable,false)) bad
      from public.gapeka_trip_legs l join public.gapeka_trips t on t.id=l.trip_id
      where l.to_station_id is not null and t.version_id=(select version_id from public.gapeka_active_dataset) group by 1) q;
-- rute matched tapi geometri kosong / jalur mengacu ke track yang tidak ada (harus 0)
select id from public.railway_route_matches where status='matched' and (path is null or length_m is null or length_m<=0);

-- E. RLS & hak akses (harus: semua tabel rls=true; anon hanya 4 RPC publik)
select c.relname, c.relrowsecurity from pg_class c join pg_namespace n on n.oid=c.relnamespace where n.nspname='public' and c.relkind='r' and not c.relrowsecurity;
select p.proname from pg_proc p join pg_namespace n on n.oid=p.pronamespace where n.nspname='public' and has_function_privilege('anon',p.oid,'execute') order by 1;
-- hanya: gapeka_running_trips, gapeka_trips_window, route_match_geometries, tracks_geojson
