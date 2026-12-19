#!/usr/bin/env bash
# The documented rollback, end to end, through the real wrapper on a real PostgreSQL server (eighth review). Applies every
# migration to a scratch database with one supabase_migrations row per file, then runs each executable rollback step
# from docs/DEPLOYMENT_MIGRATION_ORDER.md (the rollback-order list, newest first) with scripts/rollback/run-rollback.sh,
# which commits the rollback and its history-row delete together. Afterwards the schema (functions with body hashes and
# grants, policies, triggers, tables, columns, realtime publication) must equal a database that never had the rolled-back
# migrations, and the history must hold exactly the remaining files.
#   PGHOST=... PGPORT=... PGUSER=... scripts/test-rollback-wrapper-chain.sh
# It creates and drops its own databases. Never point it at staging or production.
set -euo pipefail
cd "$(dirname "$0")/.."
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
A="rentmate_chain_a_$$"
B="rentmate_chain_b_$$"
cleanup() { "${PSQL[@]}" -d postgres -c "drop database if exists $A" -c "drop database if exists $B" >/dev/null 2>&1 || true; }
trap cleanup EXIT
stubs() { sed -E "s/^create role ([a-z_]+) nologin;/do \$\$ begin create role \1 nologin; exception when duplicate_object then null; end \$\$;/" supabase/tests/supabase_stubs.sql; }
doc=docs/DEPLOYMENT_MIGRATION_ORDER.md
order=$(sed -n '/<!-- rollback-order:start -->/,/<!-- rollback-order:end -->/p' "$doc" | grep -E '^[ 0-9,]+$' | tr -d ' ' | tr ',' ' ')
[ -n "$order" ] || { echo "FAIL no rollback order in $doc"; exit 1; }
inventory=$(sed -n '/<!-- rollback-inventory:start -->/,/<!-- rollback-inventory:end -->/p' "$doc")
row() { printf '%s\n' "$inventory" | grep -E "^\| *$1 *\| \`[0-9]{14}_" | head -1; }

# Database A: every migration, with history rows.
"${PSQL[@]}" -d postgres -c "create database $A"
{ stubs; for f in supabase/migrations/*.sql; do cat "$f"; echo; done; } | "${PSQL[@]}" -d "$A" >/dev/null 2>&1
"${PSQL[@]}" -d "$A" -c "create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (version text primary key, name text, statements text[])"
for f in supabase/migrations/*.sql; do
  n=$(basename "$f" .sql)
  "${PSQL[@]}" -d "$A" -c "insert into supabase_migrations.schema_migrations (version, name) values ('${n%%_*}', '$n')"
done

fail=0
removed=()
export ROLLBACK_DB_URL="$A"
for step in $order; do
  r=$(row "$step")
  mig=$(printf '%s' "$r" | awk -F'|' '{print $3}' | tr -d ' `')
  script=$(printf '%s' "$r" | awk -F'|' '{print $4}' | tr -d ' `')
  if [ -z "$mig" ] || [ "$script" = "none" ] || [ -z "$script" ]; then echo "FAIL step $step: no migration or script in $doc"; fail=1; break; fi
  if scripts/rollback/run-rollback.sh "docs/rollback/$script" "$mig" >/dev/null 2>/tmp/chain_err_$$; then
    echo "ok   step $step: $script and the $mig history row committed together"
    removed+=("$mig")
  else
    echo "FAIL step $step: $script: $(tail -3 /tmp/chain_err_$$ | tr '\n' ' ')"; fail=1; break
  fi
done
rm -f /tmp/chain_err_$$
unset ROLLBACK_DB_URL

# Database B: only the migrations that remain.
"${PSQL[@]}" -d postgres -c "create database $B"
{
  stubs
  for f in supabase/migrations/*.sql; do
    n=$(basename "$f" .sql)
    skip=0; for m in "${removed[@]}"; do [ "$m" = "$n" ] && skip=1; done
    [ "$skip" -eq 1 ] || { cat "$f"; echo; }
  done
} | "${PSQL[@]}" -d "$B" >/dev/null 2>&1
SHAPE="select x from (
  select 'fn ' || n.nspname || '.' || p.proname || '(' || pg_get_function_identity_arguments(p.oid) || ') '
         || md5(pg_get_functiondef(p.oid)) || ' '
         || coalesce((select string_agg(a::text, ',' order by a::text) from unnest(p.proacl) a), '') as x
  from pg_proc p join pg_namespace n on n.oid = p.pronamespace where n.nspname in ('public', 'private')
  union all select 'policy ' || polrelid::regclass || ' ' || polname from pg_policy
  union all select 'trigger ' || tgrelid::regclass || ' ' || tgname from pg_trigger where not tgisinternal
  union all select 'table ' || schemaname || '.' || tablename from pg_tables where schemaname in ('public', 'private')
  union all select 'column ' || table_schema || '.' || table_name || '.' || column_name
  from information_schema.columns where table_schema in ('public', 'private')
  union all select 'publication ' || tablename from pg_publication_tables where pubname = 'supabase_realtime') s order by 1"
sa=$(mktemp); sb=$(mktemp)
"${PSQL[@]}" -d "$A" -c "$SHAPE" >"$sa"
"${PSQL[@]}" -d "$B" -c "$SHAPE" >"$sb"
if diff -q "$sa" "$sb" >/dev/null; then
  echo "ok   after ${#removed[@]} rollback steps the schema equals a database that never had them ($(wc -l <"$sa") objects compared)"
else
  echo "FAIL schema differs after the rollback chain:"; diff "$sa" "$sb" | head -20; fail=1
fi
rm -f "$sa" "$sb"
left=$("${PSQL[@]}" -d "$A" -c "select count(*) from supabase_migrations.schema_migrations")
want=$(( $(ls supabase/migrations/*.sql | wc -l) - ${#removed[@]} ))
if [ "$left" = "$want" ]; then echo "ok   history holds exactly the $want remaining migrations"; else
  echo "FAIL history rows: $left, expected $want"; fail=1; fi
exit "$fail"
