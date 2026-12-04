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
SUITES=(contact_guard_v4.sql contact_guard_v5.sql contact_guard_v6.sql contact_guard_v7.sql contact_guard_v8.sql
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
exit "$fail"
