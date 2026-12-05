-- Deletes the supabase_migrations.schema_migrations rows of migrations that were just rolled back, and fails loudly
-- unless it deleted exactly those rows. NOT a migration. Run with psql, never through the dashboard or the connector:
--
--   psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--     -v migrations=<version>_<name>[,<version>_<name>] -f scripts/rollback/delete-migration-history.sql
--
-- `migrations` is a comma-separated list of full migration file names without `.sql` (the form this process records in
-- the `name` column, with the file's own version in `version`). It raises, and so rolls back the whole psql
-- transaction (including a rollback script run in the same invocation), when:
--   - it is not running inside one transaction (psql --single-transaction);
--   - the list is empty, malformed, or names a protected row (the contact_guard_v2 alias or the staging-only row);
--   - a named migration is recorded more than once (also under another version, as the dashboard or connector record
--     it, or under its bare name), compared without case, without a ".sql" suffix and without a version prefix;
--   - a named version is recorded with no name, an empty name or another name;
--   - any named migration has no row with exactly that version and name (missing row, or a row recorded differently);
--   - more or fewer rows than named would be deleted;
--   - any row newer than the OLDEST named migration would remain: the named migrations must be exactly the newest
--     rows, so a list that skips one ("v8,v6" leaving v7) is refused, as is rolling back out of order.
-- The history table is locked (SHARE ROW EXCLUSIVE) for the rest of the transaction before anything is checked, so no
-- other session can add, change or remove a row between the checks and the commit; readers are not blocked.
-- psql does not substitute variables inside $$ bodies, so the list is passed through a transaction-local setting.
-- Prefer scripts/rollback/run-rollback.sh, which runs a rollback script and this file in one transaction with the
-- right psql flags, refuses rollback scripts with their own extra transaction control, and has a --dry-run.

-- Stop at the first error even when the caller forgot -v ON_ERROR_STOP=1: psql then exits non-zero (3) and, with
-- --single-transaction, nothing is committed.
\set ON_ERROR_STOP on

select set_config('rentmate.rollback_migrations', :'migrations', true) is not null as list_received,
       set_config('rentmate.rollback_txn', 'on', true) is not null as transaction_marked;

do $$
begin
  -- Outside a transaction block the settings above were already discarded with their own statement.
  if current_setting('rentmate.rollback_txn', true) is distinct from 'on' then
    raise exception 'history delete: run this inside one transaction (psql --single-transaction); nothing was changed';
  end if;
end
$$;

lock table supabase_migrations.schema_migrations in share row exclusive mode;

do $$
declare
  raw text := coalesce(current_setting('rentmate.rollback_migrations', true), '');
  want text[];
  got text[];
  oldest text;
  newer text;
  dup text;
begin
  select coalesce(array_agg(m order by m), '{}') into want
    from (select distinct btrim(m) as m from unnest(string_to_array(raw, ',')) m where btrim(m) <> '') s;
  if cardinality(want) = 0 then
    raise exception 'history delete: no migrations named (pass -v migrations=<version>_<name>)';
  end if;
  if exists (select 1 from unnest(want) m where m !~ '^[0-9]{14}_[a-z0-9_]+$') then
    raise exception 'history delete: % is not a list of <14-digit version>_<name>', raw;
  end if;
  if exists (select 1 from unnest(want) m where split_part(m, '_', 1) in ('20261128191534', '20261128191440')) then
    raise exception 'history delete: refusing to delete a protected row (%)', raw;
  end if;

  -- A named version recorded with no name, an empty name or another name: the ledger does not say what that row is.
  select s.version || ' ' || coalesce(nullif(s.name, ''), '<no name>') into dup
    from supabase_migrations.schema_migrations s, unnest(want) m
    where s.version = split_part(m, '_', 1) and s.name is distinct from m
    order by s.version limit 1;
  if dup is not null then
    raise exception 'history delete: version of % is recorded as row % (no name or another name); resolve the ledger first, nothing was changed', raw, dup;
  end if;

  -- The same migration recorded under another version (or under its bare name) as well as the expected row. Names are
  -- compared as the dashboard, the connector and people write them: any case, with or without ".sql", with or without
  -- a version prefix, surrounding spaces ignored.
  select s.version || ' ' || coalesce(s.name, '') into dup
    from supabase_migrations.schema_migrations s, unnest(want) m
    where lower(regexp_replace(regexp_replace(btrim(coalesce(s.name, '')), '\.sql$', '', 'i'), '^[0-9]+_', ''))
          = lower(regexp_replace(m, '^[0-9]{14}_', ''))
      and not (s.version = split_part(m, '_', 1) and s.name = m)
    order by s.version limit 1;
  if dup is not null then
    raise exception 'history delete: % is recorded more than once (also as row %); resolve the ledger first, nothing was changed', raw, dup;
  end if;

  with d as (
    delete from supabase_migrations.schema_migrations s
      using unnest(want) m
      where s.version = split_part(m, '_', 1) and s.name = m
      returning s.name
  )
  select coalesce(array_agg(name order by name), '{}') into got from d;

  if got is distinct from want then
    raise exception 'history delete: expected to delete % but matched %; nothing was changed', want, got;
  end if;

  oldest := (select min(split_part(m, '_', 1)) from unnest(want) m);
  select version || ' ' || coalesce(name, '') into newer
    from supabase_migrations.schema_migrations where version > oldest order by version limit 1;
  if newer is not null then
    raise exception 'history delete: row % is newer than %; only the newest rows can be deleted, newest first', newer, oldest;
  end if;

  raise notice 'history delete: deleted % row(s): %', cardinality(got), got;
end
$$;
