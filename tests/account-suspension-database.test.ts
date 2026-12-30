import test from 'node:test';
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {PGlite} from '@electric-sql/pglite';

// Loads the real core schema and money RPCs, applies account_suspension.sql
// twice, then runs tests/account-suspension-database.sql as different users.
test('suspended accounts cannot move money or reinstate themselves', async () => {
  const db = new PGlite();
  const sql = (name: string) => readFile(new URL(`../${name}`, import.meta.url), 'utf8');
  try {
    await db.exec(`
      create role authenticated; create role anon; create role service_role;
      create schema auth; create schema storage;
      create function auth.jwt() returns jsonb language sql stable as
        $$ select coalesce(nullif(current_setting('request.jwt.claims',true),''),'{}')::jsonb $$;
    `);
    await db.exec(await sql('core_schema.sql'));
    for (const file of ['transaction_functions.sql', 'investment_functions.sql', 'portfolio_functions.sql',
      'copytrade_functions.sql', 'airdrop_claim_functions.sql']) await db.exec(await sql(file));
    await db.exec(`grant usage on schema public, auth to authenticated;
      grant select, insert, update on all tables in schema public to authenticated;`);
    const migration = await sql('account_suspension.sql');
    await db.exec(migration); await db.exec(migration); // must be re-runnable
    await db.exec(await readFile(new URL('./account-suspension-database.sql', import.meta.url), 'utf8'));
    assert.equal((await db.query('select * from public.users')).rows.length, 0, 'Fixture rolled back');
  } finally { await db.close(); }
});
