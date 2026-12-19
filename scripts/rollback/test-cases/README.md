Crafted rollback scripts for `scripts/test-db-postgres.sh` (eighth review). Not real rollbacks; never run them on a real
database. a–c are the seventh review's reproduced preflight bypasses (non-ASCII identifiers and dollar-quote tags hiding a
COMMIT or `\gexec`); d, e and g hide a COMMIT where only the server can see it (nested DO, a procedure, dynamic EXECUTE);
f is a legitimate script with a non-ASCII tag. The test runs each through `run-rollback.sh` and through a copy with the
preflight switched off, and requires that nothing is committed unless the whole script succeeds.
