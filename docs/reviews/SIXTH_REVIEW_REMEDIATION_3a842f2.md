# Sixth-review remediation of 3a842f2

Branch `fix/sixth-review-3a842f2`, based exactly on `3a842f2dad490d2edf50d93f094da1eaf1377c5b` (recovery tag
`recovery/pre-sixth-review-fixes-3a842f2`, recovery bundle `recovery-pre-sixth-review-fixes-3a842f2.bundle`). Local
remediation only: nothing was pushed, merged, deployed or published, no APK was built or published, no staging or
production database was queried or changed, no credentials or remote settings were used, and PR #38 was not touched.
The v9 candidate, the sixth-review clone, its evidence, bundles, tags, stashes and worktrees were left as they were.
**This branch is not staging-ready on the strength of local tests**; see "Still blocked" below.

## Findings and fixes

| Finding                                         | Fix                                                                                                                                                                                                                                                                                                              | Evidence (all run locally)                                                                                                                                                                              |
| ----------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1 phone separators, emoji, real-trigger splits | Every character that is not an ASCII letter or digit, `+`, a comma or a currency symbol separates digit groups like a space; a currency symbol between groups too. Groups joined across words only when both are long (4+4, 3+6, 6+3 digits). A mobile is still ten digits starting 6-9 at group boundaries      | The review's 29 separators and 5 emoji, its 9 H1 reproductions and 3 real-trigger splits refused through the real trigger; prices, booking IDs, tables, PIN codes and quantities allowed                |
| H2 keycaps, enclosing and combining marks       | Enclosing marks and combining symbol blocks removed; any combining mark directly after an ASCII letter or digit removed, for checking only; marks after other scripts kept                                                                                                                                       | Keycaps, U+20DD/20E3/20D2/1AB0/1DC0/FE20/0483/0E31/0951/0342 cases and "pay me dir⃝ectly" refused; Hindi vowel signs unchanged; messages with keycaps and accents stored exactly as sent                |
| Phrase and fee variants, look-alikes            | 117 more look-alike code points (small capitals, IPA, regional indicators, Armenian, Cherokee, Greek, Cyrillic); misspellings, word orders, cash, bank transfer, off-app, cancellation and fee-avoidance wording; words glued across turns; payment apps named as a way to pay inside RentMate allowed           | Review's 32 phrase and 22 fee variants and the new attacks refused; in-app UPI/GPay/Paytm questions, parking cash and splitting a cafe bill allowed                                                     |
| False positives                                 | Narrower in-app payment-app exemption; "payment between us" only with "only/directly/privately"; fee questions inside the app allowed                                                                                                                                                                            | Review's 121 ordinary messages: 115 allowed, 6 refused on purpose (accepted, each contains a valid ten-digit mobile sequence)                                                                           |
| History delete: `.sql`, case and nameless rows  | Duplicates compared without case, surrounding spaces, `.sql` and a version prefix; a named version recorded with no, an empty or another name is refused                                                                                                                                                         | 3a842f2's helper accepted a `.sql` duplicate and a different-case duplicate (both rechecked on PG16); now refused in PGlite and real psql                                                               |
| History delete with the wrong transaction flags | `scripts/rollback/run-rollback.sh`: one `begin` ... `commit` around the rollback script (its own `begin;`/`commit;` removed after a preflight) and the checked delete, `ON_ERROR_STOP`, `--dry-run`, `--check`; refuses extra transaction control and psql meta-commands; the connection string is never printed | Real psql: the hazard reproduced with plain `--single-transaction` (schema rolled back, row kept); the wrapper leaves both unchanged on a wrong row, a dry run and extra control; commits both together |
| Example generator silently dropped examples     | `scripts/gen-contact-guard-v4-test.mjs` reads entries the formatter wraps over lines or writes in single quotes, and refuses to write a suite when it parsed fewer entries than the list has                                                                                                                     | Two `CONTACT_EXAMPLES_V9` entries (U+E0041 and U+1D173 between every digit) were missing from the committed `contact_guard_v9.sql`; now present (809 examples)                                          |

The v9 conversation lock, `created_at` under the lock and the suffix split check are unchanged: the migration replaces
only `private.contact_normalise`, `private.contact_has_phone`, `private.contact_rules` and
`private.contact_exempt_unit` and adds `private.contact_phone_in` (schema comparison below). The rule strings are
exported from `apps/web/src/contactGuard.ts` and used verbatim in the migration; a test checks every one is there.

## Results

| Corpus                                                    | 3a842f2                   | This branch                                                                                 |
| --------------------------------------------------------- | ------------------------- | ------------------------------------------------------------------------------------------- |
| Sixth review, exact (156 attacks, 121 ordinary)           | 94 false negatives, 16 FP | 1 FN ("Ⅸ Ⅷ", Roman numerals, no contact detail), 6 accepted FP                              |
| Sixth remediation corpus (214 attacks, 170 ordinary)      | 126 FN, 14 FP             | 0 FN, 0 FP (plus 6 accepted FP pinned as refused)                                           |
| Fifth remediation corpus (52 attacks, 155 ordinary)       | 0 FN, 0 FP                | 0 FN, 0 FP                                                                                  |
| Second review corpus (51 attacks, 58 ordinary)            | 0 FN, 3 FP                | 0 FN, the same 3 FP (unchanged, documented)                                                 |
| Apps vs PostgreSQL 16 (`private.contact_info`), 277 cases | -                         | 0 differences                                                                               |
| Trigger-level splits (review's 21 scenarios)              | 7 refused                 | 13 refused; the 6 still sent are the documented window limits and reversed or ordinary text |

Accepted false positives (refused on purpose, `docs/CONTACT_FILTER_POLICY.md`): "Order ID 7834 5612 90 for the cake",
"PNR 8745 1236 90", "Bill: 650 + 900 + 1200 = 2750", "I owe 650 + 900 + 1200", "6 7 8 9 0 1 2 3 4 5 ka table",
"98 76 54 32 10 lol counting down", and the same amounts as separate messages. Allowing them would let the same digits
through as a phone number.

## Tests run

- `npm run test:policy`, `format:check`, `lint`, `typecheck`, `build`, `test:bundle-secrets`, `test:wallet-upgrade`,
  `test:hooks` (21/21), `test:aihub` (32/32), `npm audit --omit=dev --audit-level=high` (0): pass.
- `npm test`: web 523/523 tests in 48 files, API 239/239, APK verification 43/43; `test:db` 55/55 suites on the rerun.
  The first run, with the 2,000-trial race running beside it, failed `verification_eligibility.sql` once ("Verify
  your government_id"), the pre-existing timing-dependent flake recorded in `docs/RENTMATE_FULL_APP_AUDIT.md`; the
  rerun passed.
- Android app: typecheck, 151/151 tests, config, native checks and bundle secrets: pass.
- `npm run test:db:postgres` on PostgreSQL 16.15 (UTC): contact guard v4-v10 and the schema audit all ok
  (`contact_guard_v10.sql` 24/24, 1,199 shared examples, 390 through the real trigger), 5 wrapper cases and 21
  history-delete cases ok.
- `scripts/test-contact-race.sh`, 2,000 trials on PostgreSQL 16 (plain, barrier and both-participant trials with
  phone halves, "pay me"/"directly", punctuation, emoji and keycap fragments, "pay me di"/"rectly" and three-way
  fragments): 0 failures; stored messages never read as a contact detail; stored order = checked order.
- `scripts/test-db-concurrency.sh`: all cases ok.
- `npm run test:rollback`: 43 rollback steps, each restores the previous schema, every suite ok (the grants step's
  suite fails after rollback, as it must); 44 minutes. A first run was stopped by the session's time limit after 37
  steps (all ok) and was rerun in full.
- `test:db` with the process clock at 2026-12-05 18:30 UTC, 2026-12-31 18:59 UTC and 2027-02-28 23:59:30 UTC: 55/55
  suites each.
- Schema comparison on PostgreSQL 16: all migrations then `docs/rollback/20261205_contact_guard_v10.rollback.sql`
  equals all migrations without v10 (1,567 objects, identical); v10 differs from v9 in exactly the five functions
  above.

## Still blocked or unverified

- PostgreSQL 17: not available on this machine (only 16.15); not tested.
- Staging: not touched. The staging ledger is from 2026-12-03 and must be re-read the same day before any change.
- EAS live build verification, `EXPO_TOKEN` scope, GitHub branch protection: not verified (no credentials used).
- CI itself was not run (no push); every CI step was run locally as listed.
- Unchanged from the sixth review: root `npm audit` (development) reports cross-spawn (critical, Windows-only,
  development dependency); the Android app reports 4 moderate minimatch advisories; the website says Android 8.0 while
  `minSdkVersion` is 24; `docs/RENTMATE_STAGING_PLAN.md` still mentions `supabase db push`; system chat messages still
  use the transaction time (L3).
- Residuals by design: splits over more than 5 of the sender's messages or 15 minutes (for example ten one-digit
  messages), digits in the opposite order, "pymnt direct", sarcasm with an allowed emoji, a negative lead-in sent as
  its own message.
