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

| #   | Migration                                                    | Depends on                                                                                                                                                                                                                                                                         | Needed by                                                                                                                                                                                                                                          | If missing                                                                                                                      |
| --- | ------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------- |
| 15  | `20261203140000_my_verification_progress`                    | 9                                                                                                                                                                                                                                                                                  | Verification screens on both apps                                                                                                                                                                                                                  | The apps fall back to the older yes/no status.                                                                                  |
| 16  | `20261203150000_contact_guard_v4_conversation`               | Contact guard v2 (`private.contact_message`, alias on staging) and 8 (replaces v3's `private.contact_info`)                                                                                                                                                                        | Server-side split-message protection                                                                                                                                                                                                               | Only the weaker v3 rules apply on the server. The apps' own checks are not protection.                                          |
| 17  | `20261203160000_booking_messages_page`                       | The booking chat table (already on staging)                                                                                                                                                                                                                                        | **Both apps' booking chat**                                                                                                                                                                                                                        | **Booking chat does not load. Apply before deploying either app.**                                                              |
| 18  | `20261203170000_contact_guard_v4_serialize`                  | 16                                                                                                                                                                                                                                                                                 | Closes the simultaneous split-message race                                                                                                                                                                                                         | Two halves sent at the same moment can both pass.                                                                               |
| 19  | `20261203180000_contact_guard_v5_context`                    | 16 (replaces v4's `private.contact_info`); keep after 18                                                                                                                                                                                                                           | Fewer false refusals                                                                                                                                                                                                                               | v4 refuses ordinary messages (independent review M3).                                                                           |
| 20  | `20261203190000_booking_messages_after`                      | 17 (shares its order and index)                                                                                                                                                                                                                                                    | Chat catch-up on both apps                                                                                                                                                                                                                         | The apps reload the newest page after a gap instead of catching up.                                                             |
| 21  | `20261203200000_contact_guard_v6_attached_exemption`         | 19 (replaces v5's `private.contact_info`)                                                                                                                                                                                                                                          | Closes the in-app exemption bypasses (second review, finding 2)                                                                                                                                                                                    | v5's exemption can be gamed by mentioning the app anywhere.                                                                     |
| 22  | `20261204090000_contact_guard_v7_anchored_exemption`         | 21 (replaces v6's `private.contact_info`) and 18 (replaces `private.reject_split_contact`, keeping its lock)                                                                                                                                                                       | Closes the negative-remark bypasses (third review, finding M1)                                                                                                                                                                                     | v6 allows 20 known rewordings such as "direct payment through the app is way too expensive".                                    |
| 23  | `20261204120000_contact_guard_v8_whole_sentence`             | 22 (replaces v7's `private.contact_info_joined`, `private.contact_info`, `private.reject_split_contact`; drops `private.contact_exempt_in_app`)                                                                                                                                    | Closes the fourth review's bypasses (whitespace, negative lead-ins, punctuated split continuations) and false refusals                                                                                                                             | v7 lets "I hate direct payment through the app", "pay me directly" and "direct payment through the app." + "sucks" through.     |
| 24  | `20261205090000_contact_guard_v9_normalise_and_order`        | 23 (replaces v8's `private.contact_rules`, `private.contact_info_joined`, `private.reject_split_contact`; replaces `private.screen_booking_message` so `created_at` is set under the conversation lock)                                                                            | Closes the fifth review's H1-H3 and medium findings (stray digits, invisible characters, concurrent reordering, fee avoidance)                                                                                                                     | v8 lets "at 7 9876543210", "98765\u200e43210" and two simultaneous halves of a phone number through.                            |
| 25  | `20261205180000_contact_guard_v10_separators_and_lookalikes` | 24 (replaces v9's `private.contact_normalise`, `private.contact_has_phone`, `private.contact_rules` and v8's `private.contact_exempt_unit`; adds `private.contact_phone_in`; keeps v9's lock and `created_at` order unchanged)                                                     | Closes the sixth review's H1-H2 and phrase/fee findings (punctuation, symbol and emoji separators, keycaps and combining marks, look-alike letters, cash, bank transfer and off-app wording)                                                       | v9 lets "98765:43210", "98765 🙂 43210", keycap digits and "pay me dir⃝ectly" through.                                          |
| 26  | `20261207120000_contact_guard_v11_windows_and_lookalikes`    | 25 (replaces v10's `private.contact_normalise`, `private.contact_phone_in`, `private.contact_has_phone`, `private.contact_rules` and v9's `private.reject_split_contact`; adds `private.contact_window_phone` and `private.contact_split_tail`)                                    | Closes the seventh review's contact-guard findings (digit groups split by words or letters, spoken digits next to written ones, Hindi digit words, Unicode look-alikes, false refusals of bank, cash and price-list messages, bounded split check) | v10 lets "98765 something 43210", "nine8765four3210" and "pay me đirectly" through and refuses "We need cash. Any ATM nearby?". |
| 27  | `20261207190000_contact_guard_v12_bank_prices_and_spellings` | 26 (replaces v11's `private.contact_window_phone`, `private.contact_phone_in`, `private.contact_has_phone`, `private.contact_rules`; adds `private.contact_mask_price_runs`, `private.contact_split_spoken`, `private.contact_decode_spoken`, `private.contact_has_phone_reading`) | Closes the eighth review's contact-guard findings (off-platform bank requests, price lists, remaining phone bypasses)                                                                                                                              | v11 lets "bank account de do" and "nineeightseven…" through and refuses "Options 699, 799, 999 and 1299".                       |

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

## Rollback inventory and order

Audited against the files in `supabase/migrations/` and `docs/rollback/` from the staging baseline
(`docs/STAGING_MIGRATION_LEDGER.md`: staging's newest row is the `contact_guard_v2` alias) onward.
`apps/web/src/deploymentOrder.test.ts` checks this table against the actual files: every migration has exactly one
row, the script named is the file whose first line names that migration, "none" means no such file exists, the
transaction column matches whether the script has its own `begin;`/`commit;`, and every script is rehearsed by
`scripts/test-rollback.mjs`.

<!-- rollback-inventory:start -->

| #   | Migration                                                    | Rollback script                                                  | Script transaction | Apps first                                                                       | Notes                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| --- | ------------------------------------------------------------ | ---------------------------------------------------------------- | ------------------ | -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| -   | `20261129180000_contact_guard_v2`                            | none                                                             | -                  | -                                                                                | Already on staging under the alias `20261128120000_contact_guard_v2`. Never re-applied, never rolled back by this process.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| 1   | `20261129170000_scoped_profile_creation`                     | none                                                             | -                  | Yes: onboarding (`apps/web/src/shared/profileData.ts`) calls `create_my_profile` | **No script.** Undo by restoring the pre-migration backup, or a reviewed and rehearsed forward fix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 2   | `20261130100000_disable_demo_mode`                           | none                                                             | -                  | No                                                                               | **No script**, by design: rolling back would re-enable demo profiles. The migration has its own `begin;`/`commit;` (see "Applying a migration").                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 3   | `20261130110000_push_device_registry`                        | none                                                             | -                  | Yes: the API registers push devices (`apps/api/src/push/store.ts`)               | **No script.** Creates `push_devices`; undoing it would delete stored device registrations. Backup or forward fix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 4   | `20261130120000_push_device_account_switch`                  | none                                                             | -                  | Yes: the API calls `register_push_device`                                        | **No script.** Backup or forward fix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 5   | `20261201100000_booking_meeting_place`                       | `20261201_booking_meeting_place.rollback.sql`                    | none               | Yes: place proposals in booking chat                                             | One script undoes 5 and 6 together; **not a rollback step** (below 8). **Destroys data**: drops tables `booking_place_proposals` and `booking_place_events`, and from `public.bookings` the constraint `bookings_meeting_place_shape` and ten columns: `meeting_place_kind`, `meeting_place_id`, `meeting_place_name`, `meeting_place_address`, `meeting_lat`, `meeting_lng`, `meeting_place_type`, `meeting_place_set_at`, `meeting_place_confirmed_at` (from 5) and `meeting_coords_cached_at` (from 6). `meeting_point` stays. Refuses only when re-adding constraints after the drops (place notifications, purge runs, `places` secret), so it must run in one transaction. |
| 6   | `20261201110000_meeting_place_coordinate_retention`          | `20261201_booking_meeting_place.rollback.sql`                    | none               | Yes: coordinate purge job                                                        | Covered by the script of 5; roll back 5 and 6 together.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 7   | `20261201120000_no_show_respects_meetup_evidence_forward`    | `20261201_no_show_respects_meetup_evidence_forward.rollback.sql` | none               | Yes: `booking_confirm_meetup`                                                    | On staging this also undoes the original body recorded by row `20261128191440`; keep that row, and note in the ledger that it no longer describes the live functions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 8   | `20261202100000_contact_guard_v3_false_positives`            | none                                                             | -                  | No                                                                               | **No script.** The contact-guard chain can be rolled back only down to version 3 (script of 16). Backup or forward fix.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 9   | `20261203090000_verification_and_companion_eligibility`      | `20261203_verification_and_companion_eligibility.rollback.sql`   | none               | Yes: verification and eligibility screens, admin                                 | **Destroys data**: stored verification results and eligibility rules. Refuses if the new notification kinds or secrets exist. Safe only before launch.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 10  | `20261203100000_earnings_ledgers_and_gifts`                  | `20261203_earnings_ledgers_and_gifts.rollback.sql`               | none               | Yes: gifts, earnings, admin                                                      | **Destroys data**: earnings and revenue ledgers, gifts. Refuses if gift token entries exist. Safe only while gifts stay in the sandbox.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| 11  | `20261203110000_companion_withdrawals`                       | `20261203_companion_withdrawals.rollback.sql`                    | none               | Yes: withdrawals, payout jobs, admin                                             | **Destroys data**: withdrawals and payout accounts. Does not refuse by itself: release or settle every open withdrawal first. Withdrawals stay disabled.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 12  | `20261203112000_concurrency_hardening`                       | `20261203_concurrency_hardening.rollback.sql`                    | none               | Yes: `request_withdrawal`, `send_gift`, payout events                            | Restores three function definitions (reintroduces the races it fixed).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 13  | `20261203120000_web_token_payments`                          | `20261203_web_token_payments.rollback.sql`                       | none               | Yes: web token purchase, payment jobs, admin                                     | **Destroys data**: payment orders. Refuses if web order snapshots exist. Payments stay sandbox/test-only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 14  | `20261203130000_audit_fixes`                                 | `20261203_audit_fixes.rollback.sql`                              | none               | Yes: payment resolutions, payouts, verification, admin                           | Restores the audited defects and **destroys** payment resolutions. Refuses if a payment is partially refunded or closed, or a resolution exists.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 15  | `20261203140000_my_verification_progress`                    | `20261203_my_verification_progress.rollback.sql`                 | none               | Optional: the apps fall back to the yes/no status                                | **Single statement** (`drop function if exists public.my_verification_progress()`), so atomic on its own; no `begin;`/`commit;` in the file.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 16  | `20261203150000_contact_guard_v4_conversation`               | `20261203_contact_guard_v4.rollback.sql`                         | own begin/commit   | No (server-only)                                                                 | Restores contact guard version 3.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 17  | `20261203160000_booking_messages_page`                       | `20261203_booking_messages_page.rollback.sql`                    | own begin/commit   | **Yes, required**: website, API and Android before commit `c6b169b`              | Rolling this back while the new apps are live breaks every booking chat.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 18  | `20261203170000_contact_guard_v4_serialize`                  | `20261203_contact_guard_v4_serialize.rollback.sql`               | own begin/commit   | No (server-only)                                                                 | Removes the split check's per-sender lock (reopens the simultaneous-split race).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 19  | `20261203180000_contact_guard_v5_context`                    | `20261203_contact_guard_v5.rollback.sql`                         | own begin/commit   | No (server-only)                                                                 | Restores version 4.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 20  | `20261203190000_booking_messages_after`                      | `20261203_booking_messages_after.rollback.sql`                   | own begin/commit   | No: the apps reload the newest page instead                                      | Roll back together with 17 when 17 is rolled back.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 21  | `20261203200000_contact_guard_v6_attached_exemption`         | `20261203_contact_guard_v6.rollback.sql`                         | own begin/commit   | No (server-only)                                                                 | Restores version 5.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 22  | `20261204090000_contact_guard_v7_anchored_exemption`         | `20261204_contact_guard_v7.rollback.sql`                         | own begin/commit   | No (server-only)                                                                 | Restores version 6 and the 20261203170000 split check, and drops the two v7 helper functions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 23  | `20261204120000_contact_guard_v8_whole_sentence`             | `20261204_contact_guard_v8.rollback.sql`                         | own begin/commit   | No (server-only; the apps' own check mirrors the newest rules)                   | Restores version 7 exactly and drops the two v8 helper functions.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 24  | `20261205090000_contact_guard_v9_normalise_and_order`        | `20261205_contact_guard_v9.rollback.sql`                         | own begin/commit   | No (server-only; the apps' own check mirrors the newest rules)                   | Restores version 8 exactly (also `private.screen_booking_message`, so `created_at` is the transaction start again) and drops the two v9 helper functions. Messages keep their stored `created_at`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 25  | `20261205180000_contact_guard_v10_separators_and_lookalikes` | `20261205_contact_guard_v10.rollback.sql`                        | own begin/commit   | No (server-only; the apps' own check mirrors the newest rules)                   | Restores version 9 exactly (v9's `private.contact_normalise`, `private.contact_has_phone`, `private.contact_rules`, v8's `private.contact_exempt_unit`) and drops `private.contact_phone_in`. No data changes. Run with `scripts/rollback/run-rollback.sh`.                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 26  | `20261207120000_contact_guard_v11_windows_and_lookalikes`    | `20261207_contact_guard_v11.rollback.sql`                        | own begin/commit   | No (server-only; the apps' own check mirrors the newest rules)                   | Restores version 10 exactly (v10's `private.contact_normalise`, `private.contact_phone_in`, `private.contact_has_phone`, `private.contact_rules`, v9's `private.reject_split_contact`) and drops `private.contact_window_phone` and `private.contact_split_tail`. No data changes. Run with `scripts/rollback/run-rollback.sh`.                                                                                                                                                                                                                                                                                                                                                  |
| 27  | `20261207190000_contact_guard_v12_bank_prices_and_spellings` | `20261207_contact_guard_v12.rollback.sql`                        | own begin/commit   | No (server-only; the apps' own check mirrors the newest rules)                   | Restores version 11 exactly (v11's `private.contact_window_phone`, `private.contact_phone_in`, `private.contact_has_phone`, `private.contact_rules`) and drops the four v12 helpers. No data changes. Run with `scripts/rollback/run-rollback.sh`.                                                                                                                                                                                                                                                                                                                                                                                                                               |

<!-- rollback-inventory:end -->

**Five migrations from the staging baseline have no rollback script** (1, 2, 3, 4, 8), and the `contact_guard_v2`
alias is never rolled back. For those, the only undo is the fresh backup taken before applying (prerequisite 1) or a
reviewed, rehearsed forward fix. Do not hand-write a rollback during an incident. Scripts marked "Destroys data" are
safe only before real data exists; once members have used the feature, prefer a forward fix.

### Order

1. **Apps first.** Before rolling back a migration whose "Apps first" column says yes, redeploy the website and the API
   and stop distributing the Android build at a version that does not call it. For 17 this is required: the apps from
   commit `c6b169b` on read chat history only through `booking_messages_page`. Rolling back the database while those
   apps are live breaks the booking chat for every member, the same failure as deploying the apps before the
   migration.
2. **Then migrations, newest first**, one at a time, running the suites `scripts/test-rollback.mjs` names for that step
   after each. The executable rollback steps are, in this order:

   <!-- rollback-order:start -->

   27, 26, 25, 24, 23, 22, 21, 20, 19, 18, 17, 16, 15, 14, 13, 12, 11, 10, 9

   <!-- rollback-order:end -->

   **Stop at 8.** Migration 8 (`contact_guard_v3_false_positives`) has no rollback script, so script rollback ends
   after 9. Migrations 7, 6 and 5 have scripts, but they sit below 8: running them would leave 8 applied on top of a
   schema it was not written for, and deleting their history rows would leave a gap under 8. They are not rollback
   steps in this process. To undo anything at or below 8, restore the backup taken before applying (prerequisite 1)
   or ship a reviewed forward fix. `scripts/test-rollback.mjs` still rehearses the scripts of 7 and 5/6 on a scratch
   database so they stay correct for a restored copy that never received 8; that rehearsal is not permission to run
   them on staging.

3. Contact-guard steps are server-only; the apps' own pre-send check mirrors the newest rules, so after a server
   rollback a message the app allows may be refused by the server, or the reverse. Roll the apps back too if that
   matters.
4. Some scripts refuse to run when rolling back would lose records (see Notes). That refusal is not overridden.

### Transactions, data loss and the migration-history row

Every step deletes its migration's `supabase_migrations.schema_migrations` row with
`scripts/rollback/delete-migration-history.sql`. It first locks the history table (`SHARE ROW EXCLUSIVE`: readers are
not blocked, writers wait until the transaction ends), then deletes rows only by exact version **and** name, and raises
an error, which aborts the psql transaction it runs in, when:

- it is not running inside one transaction (`--single-transaction`);
- a named row is missing, or recorded under another version or name;
- a named version is recorded with no name, an empty name or another name;
- a named migration is recorded more than once (also under another version, as the dashboard or the connector
  records it, or under its bare name), compared without case, surrounding spaces, a `.sql` suffix or a version
  prefix;
- the number of rows it would delete differs from the number named;
- any row newer than the **oldest** named migration would remain: the named migrations must be exactly the newest
  rows, so a list that skips one, or a rollback out of order, is refused;
- a protected row is named, or the list is empty or malformed.

A missing or unexpected row therefore never passes silently. `-v ON_ERROR_STOP=1` is required so psql stops at the
first error of the rollback script; the helper also sets it for itself, so when it fails psql exits non-zero (3) and,
with `--single-transaction`, nothing is committed. `npm run test:db:postgres` rehearses every one of these cases with
real psql, including a failed rollback script, a missing `ON_ERROR_STOP` and a concurrent insert held off by the lock.

- **Scripts without their own `begin;` ... `commit;`** (9-15, including the single-statement 15): run the script and
  the checked delete as **one** transaction, so either both happen or neither:

  ```bash
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
    -v migrations=<version>_<name> \
    -f docs/rollback/<script> -f scripts/rollback/delete-migration-history.sql
  ```

  `<version>_<name>` is the migration file name without `.sql`, for example
  `20261203130000_web_token_payments`. If the delete raises, the script's changes are rolled back too; investigate
  the ledger before retrying.

- **Preferred for every step: `scripts/rollback/run-rollback.sh`** (sixth review). It runs the rollback script and the
  checked delete as one transaction whatever transaction control the script carries: it refuses a script with more
  than one top-level `begin;`/`commit;` pair, any other transaction control (`rollback;`, `savepoint`, ...) or psql
  meta-commands, removes the script's own `begin;`/`commit;` lines, and runs everything between one `begin` and one
  `commit` with `ON_ERROR_STOP`, so a failing history delete also undoes the schema change. Rehearse with `--dry-run`
  first (same statements, ends with `ROLLBACK`); `--check <script>` runs only the preflight. The connection string
  comes from `ROLLBACK_DB_URL` (or the usual `PG*` variables) and is never printed:

  ```bash
  ROLLBACK_DB_URL="$STAGING_DB_URL" scripts/rollback/run-rollback.sh --dry-run \
    docs/rollback/<script> <version>_<name>
  ROLLBACK_DB_URL="$STAGING_DB_URL" scripts/rollback/run-rollback.sh docs/rollback/<script> <version>_<name>
  ```

  `npm run test:db:postgres` shows the hazard it removes (with plain `psql --single-transaction`, a script's own
  `commit;` ends the transaction early, so a failing history delete leaves the schema rolled back and the row in
  place) and that the wrapper leaves both unchanged on a wrong row, on `--dry-run` and on extra transaction control,
  and changes both together on the right row. The manual commands below remain valid but are not atomic for 16-25.

- **Scripts with their own `begin;` ... `commit;`** (16-25), run by hand: run without `--single-transaction`, which
  their `commit` would end early. The script is atomic on its own:

  ```bash
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 -f docs/rollback/<script>
  psql "$STAGING_DB_URL" -v ON_ERROR_STOP=1 --single-transaction \
    -v migrations=<version>_<name> -f scripts/rollback/delete-migration-history.sql
  ```

  The second command runs only after the script has committed and its suites pass. If it raises, the schema is
  already rolled back but the history row was not changed: stop, re-run the ledger query, and record the mismatch in
  the ledger before doing anything else. Do not delete the row by hand.

- **The script of 5 and 6 is not a step of this process** (see Order). If a restored copy without 8 ever needs it,
  it must run in one transaction with both rows
  (`-v migrations=20261201100000_booking_meeting_place,20261201110000_meeting_place_coordinate_retention`): its
  refusals come from constraints re-added **after** its drops, so outside one transaction a refusal would leave the
  tables and columns already dropped.

- **Data loss.** A rollback script removes whatever the migration added, including rows members created since. Scripts
  marked "Destroys data" in the Notes column delete records permanently; the only way back is the backup. Each step
  is safe only when the backup taken before applying is still available and you accept losing everything written to
  the dropped tables and columns since. `--single-transaction` protects against a half-applied step, not against data
  loss.

- **Never delete** the alias row `20261128191534`, the staging row `20261128191440`, or any row this process did not
  add; the helper refuses the first two. The rollback scripts themselves never touch `schema_migrations`.
- The `disable_demo_mode` exception applies to applying migration 2 (its own `begin;`/`commit;`), not to rollback: it
  has no rollback script.

## Deployment order

1. Prerequisites 1–3 above.
2. Migrations 15–24, in order.
3. **The API**, from this branch. The staging API's Supabase settings must point at `wgoscvlghavqepaojeao` first (an
   owner change on Render, not made here).
4. **The website**. Its build re-verifies the Android release manifest: with no approved release it keeps
   "Android app coming soon".
5. **A staging Android build**, kept private (internal testing only). No public APK is published by this process.

Then run the acceptance checks in `docs/RENTMATE_STAGING_ANDROID_ACCEPTANCE.md` and `RENTMATE_WEB_RELEASE_CHECKLIST.md`.
This document does not make staging or a release ready; it only fixes the order.
