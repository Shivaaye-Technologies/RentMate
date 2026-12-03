# Deployment and migration order

This is the order for applying database migrations and deploying the website and Android builds from this branch.
**Nothing here has been applied or deployed.** Every step needs written approval, a fresh backup first, and the
staging project only (`wgoscvlghavqepaojeao`). Production has none of the RentMate migrations and is out of scope.

## The one hard rule

**`20261203160000_booking_messages_page` must be applied before deploying either app version that uses it.** The
booking chat on both the website and Android (from commit `c6b169b` onward) reads history only through
`public.booking_messages_page`, with no fallback. Deploying either app first breaks the booking chat for every member
until the migration is applied.

Apply `20261203190000_booking_messages_after` in the same window. Without it the apps still work: they reload the
newest page instead of catching up after a gap.

## Prerequisites (before any migration below)

1. **Fresh staging backup**, and written approval for the exact list being applied.
2. **The staging migration ledger** (`docs/STAGING_MIGRATION_LEDGER.md`). Written on 2026-12-03 from staging's own
   `supabase_migrations.schema_migrations` (read-only queries; evidence in
   `docs/reviews/evidence/staging-schema-migrations-2026-12-03.json`). It is a snapshot: re-run its queries and
   update it before applying anything. It records:
   - **The `contact_guard_v2` alias.** Staging row `20261128191534` is named `20261128120000_contact_guard_v2` and has
     the same content as `20261129180000_contact_guard_v2.sql` (MD5 match). **Never re-apply it.** Never rename or
     insert a staging row by hand.
   - **The `20261128110000_no_show_respects_meetup_evidence` row** (staging row `20261128191440`). No repository file
     has its content; from the `booking_confirm_meetup` signature on, it is identical to
     `20261201120000_no_show_respects_meetup_evidence_forward.sql`, which is therefore idempotent there.
3. **The pending pre-existing migrations.** Staging has none of them yet. Apply them in order, one at a time, running
   the suites after each:

   | #   | Migration                                                 | Depends on / notes                                                                                               |
   | --- | --------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
   | 1   | `20261129170000_scoped_profile_creation`                  | Does not need contact guard v2.                                                                                  |
   | 2   | `20261130100000_disable_demo_mode`                        |                                                                                                                  |
   | 3   | `20261130110000_push_device_registry`                     |                                                                                                                  |
   | 4   | `20261130120000_push_device_account_switch`               | 3                                                                                                                |
   | 5   | `20261201100000_booking_meeting_place`                    |                                                                                                                  |
   | 6   | `20261201110000_meeting_place_coordinate_retention`       | 5                                                                                                                |
   | 7   | `20261201120000_no_show_respects_meetup_evidence_forward` | Idempotent on staging, which already has the original body (see ledger).                                         |
   | 8   | `20261202100000_contact_guard_v3_false_positives`         | Contact guard v2, which staging has under the alias. Then run `contact_guard_v2.sql` and `contact_guard_v3.sql`. |
   | 9   | `20261203090000_verification_and_companion_eligibility`   |                                                                                                                  |
   | 10  | `20261203100000_earnings_ledgers_and_gifts`               | 9. Copies existing settlements into the new ledgers once; then `admin_ledger_reconciliation()` must be all `ok`. |
   | 11  | `20261203110000_companion_withdrawals`                    | 10. Withdrawals stay disabled.                                                                                   |
   | 12  | `20261203112000_concurrency_hardening`                    | 10, 11                                                                                                           |
   | 13  | `20261203120000_web_token_payments`                       | Payments stay sandbox/test-only.                                                                                 |
   | 14  | `20261203130000_audit_fixes`                              | 9–13                                                                                                             |

## Migrations from this branch (after the prerequisites)

| #   | Migration                                            | Depends on                                                                                                   | Needed by                                                       | If missing                                                                                   |
| --- | ---------------------------------------------------- | ------------------------------------------------------------------------------------------------------------ | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------- |
| 15  | `20261203140000_my_verification_progress`            | 9                                                                                                            | Verification screens on both apps                               | The apps fall back to the older yes/no status.                                               |
| 16  | `20261203150000_contact_guard_v4_conversation`       | Contact guard v2 (`private.contact_message`, alias on staging) and 8 (replaces v3's `private.contact_info`)  | Server-side split-message protection                            | Only the weaker v3 rules apply on the server. The apps' own checks are not protection.       |
| 17  | `20261203160000_booking_messages_page`               | The booking chat table (already on staging)                                                                  | **Both apps' booking chat**                                     | **Booking chat does not load. Apply before deploying either app.**                           |
| 18  | `20261203170000_contact_guard_v4_serialize`          | 16                                                                                                           | Closes the simultaneous split-message race                      | Two halves sent at the same moment can both pass.                                            |
| 19  | `20261203180000_contact_guard_v5_context`            | 16 (replaces v4's `private.contact_info`); keep after 18                                                     | Fewer false refusals                                            | v4 refuses ordinary messages (independent review M3).                                        |
| 20  | `20261203190000_booking_messages_after`              | 17 (shares its order and index)                                                                              | Chat catch-up on both apps                                      | The apps reload the newest page after a gap instead of catching up.                          |
| 21  | `20261203200000_contact_guard_v6_attached_exemption` | 19 (replaces v5's `private.contact_info`)                                                                    | Closes the in-app exemption bypasses (second review, finding 2) | v5's exemption can be gamed by mentioning the app anywhere.                                  |
| 22  | `20261204090000_contact_guard_v7_anchored_exemption` | 21 (replaces v6's `private.contact_info`) and 18 (replaces `private.reject_split_contact`, keeping its lock) | Closes the negative-remark bypasses (third review, finding M1)  | v6 allows 20 known rewordings such as "direct payment through the app is way too expensive". |

After each migration:

- run the suites named in `scripts/test-rollback.mjs` for that migration;
- check `select name from supabase_migrations.schema_migrations order by version desc limit 1`;
- compare the md5 of its statements with the file;
- record it in the ledger.

Each has a rollback script in `docs/rollback/`. Roll back newest first; `npm run test:rollback` rehearses every
cumulative rollback locally.

## Applying a migration: verified, one transaction, never `supabase db push`

**`supabase db push` is prohibited against staging** unless a ledger written from staging the same day shows that the
CLI's view of the history matches. Today it does not: staging's `version` column holds the time each migration was
applied (for example `20261120213931` for `20261022210236_init`), so `db push` would treat staging's 47 rows as
unknown remote versions and every repository file as unapplied. It would refuse to run, or with `--include-all` try to
re-apply migrations, including contact guard v2 under its second name. The same applies to `supabase migration
repair`, which rewrites the history table.

Apply each migration on its own, in the order above, **as a single transaction that also records it**:

```bash
f=supabase/migrations/<version>_<name>.sql
echo "insert into supabase_migrations.schema_migrations (version, name, statements) values (:'v', :'n', array[:'body']);" |
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
    -v v="$(basename "$f" .sql | cut -d_ -f1)" -v n="$(basename "$f" .sql)" -v body="$(cat "$f")" \
    -f "$f" -f -
```

`--single-transaction` wraps both inputs: if any statement fails, nothing is applied and no row is recorded. The row
uses the file's own version and, like staging's existing rows, the full file name as `name`. `STAGING_DB_URL` comes
from the operator's environment, never from the repository. Afterwards re-run the ledger query and check that the new
row's MD5 equals the file's.

Exception: **`20261130100000_disable_demo_mode.sql` contains its own `begin;` … `commit;`.** Inside
`--single-transaction` its `commit` would end the outer transaction early. Apply it without `--single-transaction`
(its own `begin`/`commit` make it atomic, and `ON_ERROR_STOP` stops at the first error), confirm it committed, then
record its row in a separate transaction. Migrations are append-only, so the file is not changed.

The Supabase connector's `apply_migration` and the dashboard SQL editor record a new timestamp version instead of the
file's version; they are not used for these migrations.

## Rollback order (apps and migrations)

Roll back **the apps first, then the database**, and the database **newest migration first**:

1. **Apps.** Before rolling back `20261203190000_booking_messages_after` or `20261203160000_booking_messages_page`,
   redeploy the website and the API, and stop distributing the staging Android build, at a version from before
   commit `c6b169b` (the first that reads chat history through `booking_messages_page`). Rolling back the database
   while the new apps are live breaks the booking chat for every member, the same failure as deploying the apps
   before the migration.
2. **Migrations, newest first**, each with its script in `docs/rollback/`, then the suites `scripts/test-rollback.mjs`
   names for that step:
   - `20261204090000_contact_guard_v7_anchored_exemption` (`20261204_contact_guard_v7.rollback.sql`, restores v6 and the
     20261203170000 split check)
   - `20261203200000_contact_guard_v6_attached_exemption` (`20261203_contact_guard_v6.rollback.sql`, restores v5)
   - `20261203190000_booking_messages_after`
   - `20261203180000_contact_guard_v5_context` (restores v4)
   - `20261203170000_contact_guard_v4_serialize`
   - `20261203160000_booking_messages_page` (only after step 1)
   - `20261203150000_contact_guard_v4_conversation` (restores v3)
   - `20261203140000_my_verification_progress` (the apps fall back to the yes/no status)
     The contact-guard steps are server-only: the apps keep working, though their own pre-send check (which mirrors the
     newest rules) may let a message through that the older server rules then refuse, or the reverse. Roll the apps
     back too if that matters.
3. **Each rollback script runs in its own transaction** (`begin` … `commit` in the file; `psql -v ON_ERROR_STOP=1`,
   not `--single-transaction`). The scripts do not delete the `schema_migrations` row. After the script commits and
   its suites pass, delete that one row in a separate transaction and update the ledger. Never delete the alias row
   `20261128191534` or any row this branch did not add.
4. Rolling back further (migrations 1–14) uses their own scripts in the same way, newest first; some refuse to run if
   that would lose accounting records, and that refusal is not overridden.

## Deployment order

1. Prerequisites 1–3 above.
2. Migrations 15–22, in order.
3. **The API**, from this branch. The staging API's Supabase settings must point at `wgoscvlghavqepaojeao` first (an
   owner change on Render, not made here).
4. **The website**. Its build re-verifies the Android release manifest: with no approved release it keeps
   "Android app coming soon".
5. **A staging Android build**, kept private (internal testing only). No public APK is published by this process.

Then run the acceptance checks in `docs/RENTMATE_STAGING_ANDROID_ACCEPTANCE.md` and `RENTMATE_WEB_RELEASE_CHECKLIST.md`.
This document does not make staging or a release ready; it only fixes the order.
