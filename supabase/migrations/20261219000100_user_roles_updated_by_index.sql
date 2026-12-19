-- Indeks untuk foreign key updated_by (rekomendasi advisor performa Supabase).
create index user_roles_updated_by_idx on public.user_roles (updated_by);
