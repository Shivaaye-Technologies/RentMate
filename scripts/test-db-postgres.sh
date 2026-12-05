#!/usr/bin/env bash
# The contact-guard SQL suites on a real PostgreSQL server, through the real booking-chat triggers. PGlite
# (npm run test:db) runs the same files; this proves they behave the same on the server's own regex engine, Unicode
# normalisation and collation.
#
# Usage: PGHOST=... PGPORT=... PGUSER=... [PGPASSWORD=...] scripts/test-db-postgres.sh
# It creates and drops its own database (rentmate_pgsuites_<pid>). Never point it at staging or production.
set -euo pipefail
cd "$(dirname "$0")/.."

DB="rentmate_pgsuites_$$"
PSQL=(psql -X -q -At -v ON_ERROR_STOP=1)
SUITES=(contact_guard_v4.sql contact_guard_v5.sql contact_guard_v6.sql contact_guard_v7.sql contact_guard_v8.sql contact_guard_v9.sql
  contact_guard_v10.sql
  schema_security_audit.sql)
cleanup() { "${PSQL[@]}" -d postgres -c "drop database if exists $DB" >/dev/null 2>&1 || true; }
trap cleanup EXIT

"${PSQL[@]}" -d postgres -c "create database $DB"
{
  sed -E "s/^create role ([a-z_]+) nologin;/do \$\$ begin create role \1 nologin; exception when duplicate_object then null; end \$\$;/" \
    supabase/tests/supabase_stubs.sql
  for f in supabase/migrations/*.sql; do cat "$f"; echo; done
} | "${PSQL[@]}" -d "$DB" >/dev/null
echo "Migrations applied to a fresh PostgreSQL $("${PSQL[@]}" -d "$DB" -c 'show server_version') ($("${PSQL[@]}" -d "$DB" -c "select datcollate from pg_database where datname = current_database()"))."

fail=0
for s in "${SUITES[@]}"; do
  # Every suite ends with: raise exception 'ROLLED BACK. RESULTS: ...'. Anything else is a failure.
  out=$(psql -X -q -At -d "$DB" -f "supabase/tests/$s" 2>&1 || true)
  results=$(printf '%s\n' "$out" | sed -n 's/.*ROLLED BACK. RESULTS: //p' | head -1)
  if [ -z "$results" ]; then
    echo "FAIL $s: no results: $(printf '%s' "$out" | tail -3 | tr '\n' ' ')"
    fail=1
    continue
  fi
  total=0
  bad=0
  while IFS= read -r line; do
    [ -z "$line" ] && continue
    total=$((total + 1))
    case "$line" in ok*) ;; *)
      bad=$((bad + 1))
      echo "  $line"
      ;;
    esac
  done < <(printf '%s' "$results" | sed 's/; /\n/g')
  if [ "$bad" -eq 0 ]; then echo "ok   $s: $total/$total"; else echo "FAIL $s: $((total - bad))/$total"; fail=1; fi
done

# scripts/rollback/run-rollback.sh: a rollback script and the history delete commit together or not at all, whatever
# transaction control the rollback script carries. First the hazard it exists for: with psql --single-transaction the
# script's own "commit;" ends the transaction early, so a failing history delete leaves the schema rolled back and the
# history row in place.
RB=docs/rollback/20261205_contact_guard_v10.rollback.sql
M10=20261205180000_contact_guard_v10_separators_and_lookalikes
V10FILE=supabase/migrations/$M10.sql
"${PSQL[@]}" -d "$DB" -c "create schema if not exists supabase_migrations;
  create table if not exists supabase_migrations.schema_migrations (version text primary key, name text, statements text[]);
  insert into supabase_migrations.schema_migrations (version, name) values ('${M10%%_*}', '$M10')"
wstate() { "${PSQL[@]}" -d "$DB" -c "select (to_regprocedure('private.contact_phone_in(text)') is not null)::text || ' '
  || (select count(*) from supabase_migrations.schema_migrations)"; }
wcheck() { # $1 label, $2 expected state
  local got; got=$(wstate)
  if [ "$got" = "$2" ]; then echo "ok   run-rollback: $1 (v10 installed, history rows: $got)"; else
    echo "FAIL run-rollback: $1: expected $2, got $got"; fail=1; fi
}
psql -X -q -At -v ON_ERROR_STOP=1 --single-transaction -d "$DB" -f "$RB" -v migrations=20261205180000_wrong_name \
  -f scripts/rollback/delete-migration-history.sql >/dev/null 2>&1 || true
wcheck "plain psql --single-transaction with the script's own commit leaves a partial result (the hazard)" "false 1"
"${PSQL[@]}" -d "$DB" -f "$V10FILE" >/dev/null
export ROLLBACK_DB_URL="$DB"
if scripts/rollback/run-rollback.sh "$RB" 20261205180000_wrong_name >/dev/null 2>&1; then echo "FAIL run-rollback accepted a wrong history row"; fail=1; fi
wcheck "a failing history delete leaves the schema and the history unchanged" "true 1"
scripts/rollback/run-rollback.sh --dry-run "$RB" "$M10" >/dev/null 2>&1 || { echo "FAIL run-rollback --dry-run failed"; fail=1; }
wcheck "--dry-run changes nothing" "true 1"
extra=$(mktemp --suffix=.rollback.sql)
{ cat "$RB"; printf 'begin;\ncommit;\n'; } >"$extra"
if scripts/rollback/run-rollback.sh "$extra" "$M10" >/dev/null 2>&1; then echo "FAIL run-rollback ran a script with extra transaction control"; fail=1; fi
rm -f "$extra"
wcheck "a script with extra transaction control is refused before anything runs" "true 1"
scripts/rollback/run-rollback.sh "$RB" "$M10" >/dev/null 2>&1 || { echo "FAIL run-rollback failed on the right row"; fail=1; }
wcheck "the rollback and the history delete commit together" "false 0"
unset ROLLBACK_DB_URL

# The checked migration-history delete from the rollback runbook, through real psql: a missing, duplicated, misordered or
# protected row, a run outside one transaction, a failed rollback script or a missing ON_ERROR_STOP must all fail and
# leave the history (and anything run in the same transaction) unchanged; the table lock must hold off a concurrent
# insert until the delete commits.
HDB="rentmate_histdel_$$"
"${PSQL[@]}" -d postgres -c "create database $HDB"
HELPER=scripts/rollback/delete-migration-history.sql
reset_history() { # $1: extra rows (SQL values list, may be empty)
  "${PSQL[@]}" -d "$HDB" -c "set client_min_messages = warning; drop table if exists marker; drop schema if exists supabase_migrations cascade;
    create schema supabase_migrations;
    create table supabase_migrations.schema_migrations (version text primary key, name text, statements text[]);
    insert into supabase_migrations.schema_migrations (version, name) values
      ('20261128191534', '20261128120000_contact_guard_v2'),
      ('20261203200000', '20261203200000_contact_guard_v6_attached_exemption'),
      ('20261204090000', '20261204090000_contact_guard_v7_anchored_exemption'),
      ('20261204120000', '20261204120000_contact_guard_v8_whole_sentence') $1;"
}
hist() { # $1 expected "<pass|fail> <marker> <rows>", $2 migrations, $3 extra rows, $4 mode
  reset_history "${3:-}"
  local args
  case "${4:-std}" in
    std) args=(-v ON_ERROR_STOP=1 --single-transaction -c "create table marker (x int)") ;;
    no_stop) args=(--single-transaction -c "create table marker (x int)") ;;
    no_txn) args=(-v ON_ERROR_STOP=1 -c "create table marker (x int)") ;;
    script_fails) args=(--single-transaction -c "create table marker (x int)" -c "select 1 / 0") ;;
  esac
  if psql -X -q -At -d "$HDB" "${args[@]}" -v migrations="$2" -f "$HELPER" >/dev/null 2>&1; then got=pass; else got=fail; fi
  state="$("${PSQL[@]}" -d "$HDB" -c "select (to_regclass('marker') is not null)::text || ' ' || count(*)
    from supabase_migrations.schema_migrations")"
  if [ "$got $state" = "$1" ]; then echo "ok   history delete (${4:-std}: ${2:-<none>}${3:+ + extra row}): $got, marker+rows $state"; else
    echo "FAIL history delete (${4:-std}: $2 $3): expected $1, got $got $state"
    fail=1
  fi
}
V8=20261204120000_contact_guard_v8_whole_sentence
V7=20261204090000_contact_guard_v7_anchored_exemption
V6=20261203200000_contact_guard_v6_attached_exemption
hist "pass true 3" "$V8"
hist "pass true 2" "$V8,$V7"
hist "fail false 4" 20261204120000_contact_guard_v9
hist "fail false 4" 20261204999999_contact_guard_v8_whole_sentence
hist "fail false 4" "$V7"
hist "fail false 4" "$V8,$V6"
hist "fail false 4" 20261128191534_contact_guard_v2
hist "fail false 4" ""
hist "fail false 4" "v8; drop table supabase_migrations.schema_migrations"
hist "fail false 5" "$V8" ", ('20261201000000', '$V8')"
hist "fail false 5" "$V8" ", ('20261202000000', 'contact_guard_v8_whole_sentence')"
# Duplicates written with a .sql suffix, in another case or with no name are refused too (sixth review).
hist "fail false 5" "$V8" ", ('20261201000000', '$V8.sql')"
hist "fail false 5" "$V8" ", ('20261201000001', 'Contact_Guard_V8_Whole_Sentence')"
hist "fail false 5" "$V8" ", ('20261201000002', ' 20261204120000_CONTACT_GUARD_V8_WHOLE_SENTENCE.SQL ')"
hist "fail false 5" "$V8" ", ('20261205000000', null)"
hist "fail false 5" 20261205000000_contact_guard_v9 ", ('20261205000000', null)"
hist "fail false 5" 20261205000000_contact_guard_v9 ", ('20261205000000', '')"
hist "fail false 4" 20261204120000_contact_guard_v9 "" no_stop
hist "fail true 4" "$V8" "" no_txn
hist "fail false 4" "$V8" "" script_fails
# A concurrent insert waits for the delete's lock and lands only after it commits.
reset_history ""
( psql -X -q -At -v ON_ERROR_STOP=1 --single-transaction -d "$HDB" -v migrations="$V8" -f "$HELPER" \
    -c "select pg_sleep(1.5)" >/dev/null 2>&1 ) &
sleep 0.4
t0=$(date +%s%N)
"${PSQL[@]}" -d "$HDB" -c "insert into supabase_migrations.schema_migrations (version, name) values ('20261206000000', '20261206000000_concurrent')"
t1=$(date +%s%N)
wait
waited=$(((t1 - t0) / 1000000))
rows="$("${PSQL[@]}" -d "$HDB" -c "select string_agg(version, ',' order by version) from supabase_migrations.schema_migrations")"
if [ "$waited" -ge 800 ] && [ "$rows" = "20261128191534,20261203200000,20261204090000,20261206000000" ]; then
  echo "ok   history delete holds off a concurrent insert until it commits (waited ${waited} ms)"
else
  echo "FAIL history delete lock: waited ${waited} ms, rows $rows"
  fail=1
fi
"${PSQL[@]}" -d postgres -c "drop database if exists $HDB" >/dev/null
exit "$fail"
