-- Anon tidak boleh menjalankan private.is_admin(); pisahkan kebijakan baca untuk anon dan authenticated.
drop policy gapeka_versions_select on public.gapeka_dataset_versions;
drop policy gapeka_trips_select on public.gapeka_trips;
drop policy gapeka_stops_select on public.gapeka_trip_stops;

create policy gapeka_versions_select_anon on public.gapeka_dataset_versions for select to anon
  using (status = 'active');
create policy gapeka_versions_select_auth on public.gapeka_dataset_versions for select to authenticated
  using (status = 'active' or (select private.is_admin()));

create policy gapeka_trips_select_anon on public.gapeka_trips for select to anon
  using ((select private.is_active_gapeka(version_id)));
create policy gapeka_trips_select_auth on public.gapeka_trips for select to authenticated
  using ((select private.is_active_gapeka(version_id)) or (select private.is_admin()));

create policy gapeka_stops_select_anon on public.gapeka_trip_stops for select to anon
  using (exists (select 1 from public.gapeka_trips t where t.id = trip_id and (select private.is_active_gapeka(t.version_id))));
create policy gapeka_stops_select_auth on public.gapeka_trip_stops for select to authenticated
  using ((select private.is_admin()) or exists (
    select 1 from public.gapeka_trips t where t.id = trip_id and (select private.is_active_gapeka(t.version_id))));
