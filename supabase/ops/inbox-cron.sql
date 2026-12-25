-- OPERASIONAL (bukan migrasi): menjadwalkan pekerja latar Inbox. JANGAN dijalankan sebelum disetujui pemilik.
-- Prasyarat (tindakan pemilik, tanpa membagikan nilai rahasia lewat chat):
--   1) Vercel env (server): INBOX_JOB_SECRET (acak >= 32 karakter), SUPABASE_SERVICE_ROLE_KEY, NVIDIA_API_KEY (opsional; tanpa ini ekstraksi = "perlu input manual").
--   2) Rahasia yang sama disimpan di Supabase Vault dengan nama 'inbox_job_secret':
--        select vault.create_secret('<NILAI-YANG-SAMA-DENGAN-INBOX_JOB_SECRET>', 'inbox_job_secret');
--   3) Aktifkan ekstensi: pg_cron dan pg_net (Dashboard -> Database -> Extensions, atau create extension).
create extension if not exists pg_cron;
create extension if not exists pg_net;

-- Setiap menit. Endpoint idempoten; job diklaim atomik, jadi pemanggilan tumpang-tindih aman.
select cron.schedule(
  'inbox-jobs-run', '* * * * *',
  $$ select net.http_post(
       url := 'https://railhuib-xiters1.vercel.app/api/inbox/jobs/run',
       headers := jsonb_build_object('content-type', 'application/json',
                                     'x-job-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'inbox_job_secret')),
       body := '{}'::jsonb,
       timeout_milliseconds := 55000) $$);

-- Menghentikan: select cron.unschedule('inbox-jobs-run');
