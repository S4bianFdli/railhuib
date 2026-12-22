// Replika lokal terisolasi (PGlite + PostGIS) untuk menguji migrasi TANPA menyentuh Supabase. Menambahkan shim auth/role Supabase.
import { PGlite } from '@electric-sql/pglite';
import { postgis } from '@electric-sql/pglite-postgis';
import { pg_trgm } from '@electric-sql/pglite/contrib/pg_trgm';
import { readFileSync, readdirSync } from 'fs';
export async function makeDb(dir=new URL('../../../supabase/migrations', import.meta.url).pathname, upto=null) {
  const db = new PGlite({ extensions: { postgis, pg_trgm } });
  await db.exec(`
    create schema extensions; create extension postgis schema extensions;
    create schema auth;
    create role anon nologin; create role authenticated nologin; create role service_role nologin;
    create table auth.users (id uuid primary key default gen_random_uuid(), email text, raw_user_meta_data jsonb default '{}'::jsonb);
    create function auth.uid() returns uuid language sql stable as $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
    create function auth.role() returns text language sql stable as $$ select coalesce(nullif(current_setting('request.jwt.claim.role', true), ''), 'anon') $$;
    set search_path = public, extensions;
    grant usage on schema auth, extensions to anon, authenticated, service_role;
    grant usage, create on schema public to anon, authenticated, service_role;
    alter default privileges in schema public grant all on tables to anon, authenticated, service_role;
    alter default privileges in schema public grant all on functions to anon, authenticated, service_role;
  `);
  const files = readdirSync(dir).filter(f => f.endsWith('.sql')).sort();
  const log = [];
  for (const f of files) {
    if (upto && f > upto) break;
    try { await db.exec(readFileSync(`${dir}/${f}`, 'utf8')); log.push(['ok', f]); }
    catch (e) { log.push(['FAIL', f, e.message.slice(0, 200)]); }
  }
  return { db, log };
}
if (process.argv[1].endsWith('local-db.mjs')) { const { log } = await makeDb(); for (const l of log) console.log(l.join(' ')); }
