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
# ON_ERROR_STOP, so any error rolls back everything. The script body itself runs as one EXECUTE inside a DO block, where
# PostgreSQL refuses COMMIT/ROLLBACK and psql meta-commands are plain text, so no script can commit part of itself; a
# marker set before the script and checked after it is a second check. --dry-run runs the same statements and ends
# with ROLLBACK.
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

# Seventh review: the preflight reads the script the way PostgreSQL does. A small tokenizer skips -- and /* */ comments
# (nested), '...' and E'...' strings, "..." identifiers and dollar-quoted bodies with or without a tag ($$, $fn$), and
# splits the rest into statements at ";". It reports every statement that starts with a transaction-control word
# (anywhere on a line, not only alone on one), every backslash outside quotes (a psql meta-command such as \gexec after
# a statement), and an unterminated string, comment or body. Allowed: no transaction control at all, or "begin;" as
# the first statement and "commit;" as the last, each alone on its line.
# Eighth review: identifiers and dollar-quote tags may contain non-ASCII letters (PostgreSQL allows "é$$" as an
# identifier and "$é$" as a tag). The tokenizer reads bytes (LC_ALL=C) and treats every byte >= 0x80 as an identifier
# byte, so "é$$" is never mistaken for the start of a dollar quote and "$é$" is one.
scan=$(LC_ALL=C awk '
  function ident(ch) { return (ch != "" && (index("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_$", ch) > 0 || ch > "\177")) }
  function tagstart(ch) { return (ch != "" && (index("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz_", ch) > 0 || ch > "\177")) }
  function tagchar(ch) { return (ch != "" && (index("ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_", ch) > 0 || ch > "\177")) }
  # The dollar-quote opener at position i ("$$" or "$tag$"), or "" when there is none.
  function opener(i,   j, ch) {
    if (substr(src, i + 1, 1) == "$") return "$$"
    if (!tagstart(substr(src, i + 1, 1))) return ""
    for (j = i + 2; j <= n; j++) {
      ch = substr(src, j, 1)
      if (ch == "$") return substr(src, i, j - i + 1)
      if (!tagchar(ch)) return ""
    }
    return ""
  }
  function flush(   w) {
    if (stmt ~ /[^ \t\r\n]/) {
      w = tolower(stmt); gsub(/^[ \t\r\n]+/, "", w); gsub(/[ \t\r\n]+/, " ", w)
      split(w, ws, " ")
      nst++
      if (nst == 1) print "FIRST " sline " " ws[1]
      lastline = sline; lastword = ws[1]
      if (ws[1] ~ /^(begin|commit|rollback|end|abort|start|savepoint|release|prepare|checkpoint)$/) print "CTRL " sline " " ws[1] " " ws[2]
    }
    stmt = ""; sline = 0
  }
  { src = src $0 "\n" }
  END {
    n = length(src); st = "n"; line = 1; depth = 0; tag = ""; stmt = ""; sline = 0; nst = 0
    for (i = 1; i <= n; i++) {
      c = substr(src, i, 1); d = substr(src, i + 1, 1)
      if (st == "n") {
        if (c == "-" && d == "-") { st = "line"; continue }
        if (c == "/" && d == "*") { st = "block"; depth = 1; i++; continue }
        if (c == "\047") {
          p = substr(src, i - 1, 1); pp = substr(src, i - 2, 1)
          st = ((p == "E" || p == "e") && !ident(pp)) ? "e" : "s"
          if (sline == 0) sline = line; stmt = stmt "x"; continue
        }
        if (c == "\"") { st = "dq"; if (sline == 0) sline = line; stmt = stmt "x"; continue }
        if (c == "$" && !ident(substr(src, i - 1, 1)) && (tag = opener(i)) != "") {
          st = "dol"; i += length(tag) - 1; if (sline == 0) sline = line; stmt = stmt " x "; continue
        }
        if (c == "\\") print "BACKSLASH " line
        if (c == ";") { flush(); }
        else { if (sline == 0 && c !~ /[ \t\r\n]/) sline = line; stmt = stmt c }
        if (c == "\n") line++
        continue
      }
      if (c == "\n") line++
      if (st == "line") { if (c == "\n") { st = "n"; stmt = stmt " " } continue }
      if (st == "block") {
        if (c == "/" && d == "*") { depth++; i++; continue }
        if (c == "*" && d == "/") { depth--; i++; if (depth == 0) { st = "n"; stmt = stmt " " } }
        continue
      }
      if (st == "s") { if (c == "\047") { if (d == "\047") i++; else st = "n" } continue }
      if (st == "e") { if (c == "\\") { i++; continue } if (c == "\047") { if (d == "\047") i++; else st = "n" } continue }
      if (st == "dq") { if (c == "\"") { if (d == "\"") i++; else st = "n" } continue }
      if (st == "dol") { if (substr(src, i, length(tag)) == tag) { i += length(tag) - 1; st = "n" } continue }
    }
    flush()
    if (st != "n") print "UNTERMINATED " st
    print "LAST " lastline " " lastword
  }
' "$script")
bad=0
problems=$(printf '%s\n' "$scan" | grep -E '^(BACKSLASH|UNTERMINATED) ' || true)
ctrl=$(printf '%s\n' "$scan" | grep '^CTRL ' || true)
first=$(printf '%s\n' "$scan" | sed -n 's/^FIRST //p')
last=$(printf '%s\n' "$scan" | sed -n 's/^LAST //p')
bline=""
cline=""
if [ -n "$ctrl" ]; then
  # Exactly: the first statement "begin" and the last "commit", nothing else, each the whole of its own line.
  if [ "$(printf '%s\n' "$ctrl" | wc -l)" -ne 2 ]; then bad=1; fi
  bline=$(printf '%s\n' "$ctrl" | awk '$3 == "begin" && $4 == "" { print $2; exit }')
  cline=$(printf '%s\n' "$ctrl" | awk '$3 == "commit" && $4 == "" { print $2; exit }')
  if [ -z "$bline" ] || [ -z "$cline" ] || [ "$first" != "$bline begin" ] || [ "$last" != "$cline commit" ]; then bad=1; fi
  if [ "$bad" -eq 0 ]; then
    for l in "$bline:begin;" "$cline:commit;"; do
      got=$(sed -n "${l%%:*}p" "$script" | tr 'A-Z' 'a-z' | sed -E 's/--.*$//; s/^[[:space:]]+//; s/[[:space:]]+$//')
      [ "$got" = "${l#*:}" ] || bad=1
    done
  fi
fi
if [ -n "$problems" ] || [ "$bad" -ne 0 ]; then
  echo "run-rollback: $script must have no transaction control, or \"begin;\" as the first statement and \"commit;\" as the last, each alone on its line; no psql meta-commands; nothing unterminated. Found:" >&2
  printf '%s\n' "$problems" "$ctrl" | grep . >&2 || true
  exit 2
fi

if [ "$check" -eq 1 ]; then echo "run-rollback: $script passes the preflight"; exit 0; fi

body=$(mktemp)
trap 'rm -f "$body"' EXIT
awk -v b="$bline" -v c="$cline" 'NR != b && NR != c' "$script" >"$body"

rand() { od -An -N8 -tx1 /dev/urandom | tr -d ' \n'; }
tag="rb_$(rand)"
dotag="rbdo_$(rand)"
if grep -qF -- "$tag" "$body" || grep -qF -- "$dotag" "$body"; then
  echo "run-rollback: could not choose a quoting tag absent from $script; try again" >&2
  exit 2
fi
end=commit
[ "$dry" -eq 1 ] && end=rollback
conn=()
[ -n "${ROLLBACK_DB_URL:-}" ] && conn=(-d "$ROLLBACK_DB_URL")
# No --single-transaction: the explicit begin below is the one transaction; ON_ERROR_STOP makes psql stop and exit 3 at
# the first error, and the open transaction is then rolled back when the connection closes.
{
  printf '\\set ON_ERROR_STOP on\nbegin;\n'
  # Seventh review: a transaction-local marker set before the script and checked right after it. If anything in the
  # script ended the transaction (a COMMIT the preflight could not see), the marker is gone, this check fails, psql
  # stops, and the history delete never runs. It cannot undo what such a COMMIT already committed; it makes the run
  # fail loudly instead of finishing as if it were atomic.
  printf "select set_config('rentmate.rollback_wrapper', 'open', true) is not null as wrapper_open;\n"
  # Eighth review: the script body runs as ONE dynamic statement inside a DO block. PostgreSQL refuses transaction
  # control there ("EXECUTE of transaction commands is not implemented"; COMMIT in a nested DO or a procedure is
  # "invalid transaction termination"), and psql does not read backslash commands inside a dollar-quoted string, so
  # whatever the preflight might miss, nothing in the script can commit or run a meta-command: any such statement
  # fails and the whole transaction rolls back. The quoting tags are random and checked to be absent from the body.
  printf 'do $%s$ begin execute $%s$\n' "$dotag" "$tag"
  cat "$body"
  printf '\n$%s$; end $%s$;\n' "$tag" "$dotag"
  printf "do \$wrapper\$ begin if current_setting('rentmate.rollback_wrapper', true) is distinct from 'open' then raise exception 'run-rollback: the rollback script ended the transaction early; the history delete was not run'; end if; end \$wrapper\$;\n"
  printf '\n\\set migrations %s\n' "'$migrations'"
  grep -v '^\\set ON_ERROR_STOP' scripts/rollback/delete-migration-history.sql
  printf '\n%s;\n' "$end"
} | psql -X -q -v ON_ERROR_STOP=1 "${conn[@]}" -f - >/dev/null
if [ "$dry" -eq 1 ]; then echo "run-rollback: dry run of $script passed; everything was rolled back"; else
  echo "run-rollback: $script and the history delete for $migrations committed together"; fi
