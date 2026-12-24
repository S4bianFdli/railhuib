-- Phase 7.1b: index untuk foreign key baru (additive, idempotent)
create index if not exists locomotives_merged_into_idx on public.locomotives (merged_into) where merged_into is not null;
create index if not exists rolling_stock_merged_into_idx on public.rolling_stock_units (merged_into) where merged_into is not null;
create index if not exists liveries_merged_into_idx on public.liveries (merged_into) where merged_into is not null;
create index if not exists train_formations_merged_into_idx on public.train_formations (merged_into) where merged_into is not null;
create index if not exists sensus_reviewed_by_idx on public.sensus_submissions (reviewed_by) where reviewed_by is not null;
