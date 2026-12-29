import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

// Runs kyc_documents.sql against a minimal stand-in for Supabase's auth/storage
// schemas plus the real kyc_submissions table and policies from core_schema.sql.
test('kyc-documents migration keeps ID images private and blocks self-approval', async () => {
  const db = new PGlite();
  try {
    await db.exec(`
      create role authenticated; create role anon;
      create schema auth; create schema storage;
      create function auth.jwt() returns jsonb language sql stable as
        $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
      create function storage.foldername(name text) returns text[] language sql immutable as
        $$ select string_to_array(name,'/') $$;
      create table public.users(id text primary key,email text,role text);
      create function public.is_admin() returns boolean language sql stable security definer set search_path='' as
        $$ select exists(select 1 from public.users where id=auth.jwt()->>'sub' and role='admin') $$;
      create table storage.buckets(id text primary key,name text,public boolean,file_size_limit bigint,allowed_mime_types text[]);
      create table storage.objects(bucket_id text,name text,primary key(bucket_id,name));
      alter table storage.objects enable row level security;
      grant usage on schema auth,storage,public to authenticated;
      grant select,insert,update,delete on storage.objects to authenticated;
      grant select on public.users to authenticated;
    `);
    const core = await readFile(new URL('../core_schema.sql', import.meta.url), 'utf8');
    const start = core.indexOf('create table if not exists kyc_submissions');
    const end = core.indexOf('-- ──', start);
    await db.exec(core.slice(start, end));
    await db.exec('grant select,insert,update on public.kyc_submissions to authenticated;');

    const migration = await readFile(new URL('../kyc_documents.sql', import.meta.url), 'utf8');
    await db.exec(migration); await db.exec(migration); // must be re-runnable
    await db.exec(await readFile(new URL('./kyc-documents-database.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query('select * from public.users')).rows.length, 0, 'Fixture rolled back');
  } finally { await db.close(); }
});
