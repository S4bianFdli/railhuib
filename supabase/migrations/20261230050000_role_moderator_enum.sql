-- Role Moderator (nilai enum baru; dipakai pada migrasi berikutnya agar sudah ter-commit).
alter type public.app_role add value if not exists 'moderator';
