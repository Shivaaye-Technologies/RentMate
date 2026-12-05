#!/usr/bin/env bash
# Runs one rollback script from docs/rollback/ and the checked history delete (delete-migration-history.sql) as ONE
# transaction, so a schema rollback and its history rows are undone together or not at all. NOT run by CI against any
# real database; operators run it by hand after review (docs/DEPLOYMENT_MIGRATION_ORDER.md).
#
#   ROLLBACK_DB_URL=... scripts/rollback/run-rollback.sh [--dry-run] <docs/rollback/<file>.rollback.sql> <migrations>
#   scripts/rollback/run-rollback.sh --check <file>.rollback.sql   (preflight only; no database)
#
# <migrations> is the comma-separated list for delete-migration-history.sql (<version>_<name>, without .sql).
# The connection string is read from ROLLBACK_DB_URL (or the usual PG* variables when it is unset) and never printed.
#
# Why a wrapper: rollback scripts carry their own "begin;" and "commit;". Run with psql --single-transaction, that inner
# commit ends psql's transaction early, so the schema change is committed before the history delete runs, and a failing
# history delete then leaves a partial result. Run without -v ON_ERROR_STOP=1, psql carries on after an error. This
# wrapper checks the script has one top-level "begin;" and one "commit;" (or neither) and no other transaction control,
# removes those two lines, and runs the script and the history delete inside a single begin ... commit with
# ON_ERROR_STOP, so any error rolls back everything. --dry-run runs the same statements and ends with ROLLBACK.
set -euo pipefail
cd "$(dirname "$0")/../.."

dry=0
check=0
if [ "${1:-}" = "--dry-run" ]; then dry=1; shift; fi
if [ "${1:-}" = "--check" ] && [ $# -eq 2 ]; then check=1; set -- "$2" 20000101000000_check_only; fi
if [ $# -ne 2 ]; then
  echo "usage: ROLLBACK_DB_URL=... $0 [--dry-run] <rollback.sql> <version>_<name>[,<version>_<name>]" >&2
  exit 2
fi
script=$1
migrations=$2
case "$script" in *.rollback.sql) ;; *)
  echo "run-rollback: $script is not a *.rollback.sql file" >&2
  exit 2
  ;;
esac
[ -f "$script" ] || { echo "run-rollback: $script not found" >&2; exit 2; }
if ! printf '%s' "$migrations" | grep -Eq '^[0-9]{14}_[a-z0-9_]+(,[0-9]{14}_[a-z0-9_]+)*$'; then
  echo "run-rollback: migrations must be <14-digit version>_<name>[,...] without .sql" >&2
  exit 2
fi

# Transaction control outside dollar-quoted bodies. Function bodies contain plpgsql "begin" lines without a semicolon,
# which are not transaction control; this only looks at whole-line statements.
control=$(awk '
  /\$\$/ { n = gsub(/\$\$/, "$$"); if (n % 2 == 1) inbody = !inbody; next }
  inbody { next }
  { line = tolower($0); sub(/--.*/, "", line); gsub(/^[ \t]+|[ \t]+$/, "", line) }
  line ~ /^(begin|commit|rollback|end|abort|start transaction|savepoint|release|prepare transaction|commit prepared|rollback prepared)([ ;]|$)/ { print NR ": " line }
' "$script")
begins=$(printf '%s\n' "$control" | grep -c ': begin;$' || true)
commits=$(printf '%s\n' "$control" | grep -c ': commit;$' || true)
others=$(printf '%s\n' "$control" | grep -v ': begin;$' | grep -v ': commit;$' | grep -c . || true)
if [ "$begins" -ne "$commits" ] || [ "$begins" -gt 1 ] || [ "$others" -ne 0 ]; then
  echo "run-rollback: $script must have one top-level 'begin;' and one 'commit;' (or neither) and no other transaction control; found:" >&2
  printf '%s\n' "$control" >&2
  exit 2
fi
if grep -Eq '^\\' "$script"; then
  echo "run-rollback: $script contains psql meta-commands; refusing" >&2
  exit 2
fi

if [ "$check" -eq 1 ]; then echo "run-rollback: $script passes the preflight"; exit 0; fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT
awk -v b="$(printf '%s\n' "$control" | sed -n 's/: begin;$//p')" -v c="$(printf '%s\n' "$control" | sed -n 's/: commit;$//p')" \
  'NR != b && NR != c' "$script" >"$body"

end=commit
[ "$dry" -eq 1 ] && end=rollback
conn=()
[ -n "${ROLLBACK_DB_URL:-}" ] && conn=(-d "$ROLLBACK_DB_URL")
# No --single-transaction: the explicit begin below is the one transaction; ON_ERROR_STOP makes psql stop and exit 3 at
# the first error, and the open transaction is then rolled back when the connection closes.
{
  printf '\\set ON_ERROR_STOP on\nbegin;\n'
  cat "$body"
  printf '\n\\set migrations %s\n' "'$migrations'"
  grep -v '^\\set ON_ERROR_STOP' scripts/rollback/delete-migration-history.sql
  printf '\n%s;\n' "$end"
} | psql -X -q -v ON_ERROR_STOP=1 "${conn[@]}" -f - >/dev/null
if [ "$dry" -eq 1 ]; then echo "run-rollback: dry run of $script passed; everything was rolled back"; else
  echo "run-rollback: $script and the history delete for $migrations committed together"; fi
