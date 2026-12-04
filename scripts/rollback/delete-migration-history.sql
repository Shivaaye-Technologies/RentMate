-- Deletes the supabase_migrations.schema_migrations rows of migrations that were just rolled back, and fails loudly
-- unless it deleted exactly those rows. NOT a migration. Run with psql, never through the dashboard or the connector:
--
--   psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
--     -v migrations=<version>_<name>[,<version>_<name>] -f scripts/rollback/delete-migration-history.sql
--
-- `migrations` is a comma-separated list of full migration file names without `.sql` (the form this process records in
-- the `name` column, with the file's own version in `version`). It raises, and so rolls back the whole psql
-- transaction (including a rollback script run in the same invocation), when:
--   - the list is empty or names a protected row (the contact_guard_v2 alias or the staging-only row);
--   - any named migration has no row with exactly that version and name (missing row, or a row recorded differently);
--   - more or fewer rows than named would be deleted;
--   - a row newer than the newest named migration would remain (rolling back out of order).
-- psql does not substitute variables inside $$ bodies, so the list is passed through a transaction-local setting.
select set_config('rentmate.rollback_migrations', :'migrations', true) is not null as list_received;

do $$
declare
  raw text := coalesce(current_setting('rentmate.rollback_migrations', true), '');
  want text[];
  got text[];
  newest text;
  newer text;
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

  newest := (select max(split_part(m, '_', 1)) from unnest(want) m);
  select version || ' ' || coalesce(name, '') into newer
    from supabase_migrations.schema_migrations where version > newest order by version limit 1;
  if newer is not null then
    raise exception 'history delete: row % is newer than %; roll back newest first', newer, newest;
  end if;

  raise notice 'history delete: deleted % row(s): %', cardinality(got), got;
end
$$;
