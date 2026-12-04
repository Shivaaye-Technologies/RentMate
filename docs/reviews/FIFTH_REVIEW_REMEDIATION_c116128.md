# Fifth-review remediation of c116128

Branch `fix/fifth-review-c116128`, based exactly on `c11612812ca0ad6a8d0e4a6c20aeacb0d2c51a73` (recovery tag
`recovery/pre-fifth-review-fixes-c116128`). Local remediation only: nothing was pushed, merged, deployed or published,
and no staging or production database was queried or changed. **This branch is not staging-ready on the strength of
local tests**; see "Still blocked" below.

## Findings and fixes

| Finding                                                     | Fix                                                                                                                                                                                                                                                            | Evidence (all run locally)                                                                                                                           |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| H1 stray digits hide a mobile number                        | Numbers read as digit groups; a mobile may start and end at any group boundary; digit-only messages of a split check read together                                                                                                                             | All 11 review examples refused through the real trigger; prices, tables, PIN codes and booking numbers allowed                                       |
| H2 invisible characters                                     | `private.contact_normalise` / `normalise`: format, bidi, filler, variation-selector, tag and C0/C1 characters removed; all Unicode decimal digits, Unicode 16 outlined letters/digits and Cyrillic/Greek look-alikes mapped to ASCII; stored message unchanged | The review's 25 characters x 5 positions (125 cases) refused; code-point parity: 61 differences, none touching a character a rule reads              |
| H3 concurrent reordering and the self-disabling split check | One advisory lock per conversation; `created_at` set under it (also in `private.screen_booking_message`, which reset it to the transaction start); every run of recent messages ending with the new one checked                                                | `scripts/test-contact-race.sh`: 2,400 trials (plain, barrier, both participants), 0 failures; the same script on c116128: 249 failures in 200 trials |
| M1 phone split by filler messages                           | Digit-only messages joined whatever was sent between them                                                                                                                                                                                                      | "98765", "ok", "so", "yes", "43210" refused                                                                                                          |
| M2 fee avoidance not covered                                | Fee avoidance, cancel-for-cash, settling outside, transferring money personally, cash on the day                                                                                                                                                               | All 7 review examples and the corpus's other fee, cash and settle-outside attacks refused; fee questions inside the app allowed                      |
| M3 misspellings, spacing, look-alikes, split words          | Misspellings of "direct"/"payment", spaced letters, Cyrillic/Greek look-alikes, words split across messages in one turn                                                                                                                                        | "d1rect", "paymnt", "dirrectly", "p a y", "d.i.r.e.c.t.l.y", "dirеctly", "pay me di" + "rectly" refused                                              |
| L1-L3 checked history delete                                | Named rows must be exactly the newest; duplicates under another version or bare name refused; table locked; refuses outside one transaction; sets ON_ERROR_STOP itself                                                                                         | 16 PGlite cases, 15 real-psql cases including a failed rollback script, a missing ON_ERROR_STOP and a concurrent insert held off (about 1.1 s)       |
| L4 tests fail 18:00-18:59 UTC                               | Database tests book at noon Asia/Kolkata; a unit test forbids the UTC-hour pattern; booking rules unchanged                                                                                                                                                    | With the process clock at 18:30 UTC: this branch 54/54 suites; c116128 7 suites fail ("The companion is not available at that time")                 |
| L5 real-PostgreSQL tests not in CI                          | `test:db:postgres` and `test-contact-race.sh` (300 trials) run in the `db-concurrency` job (timeout 30 minutes)                                                                                                                                                | Workflow file only; CI itself not run (no push)                                                                                                      |

## Accepted trade-offs and residuals

- Refused on purpose: three space-separated amounts that read as a mobile number ("750 900 1200", also as three
  messages; refused by version 8 too), "pay you in cash"/"in person", misspelt in-app questions, and "Whats" then "app
  do you use?" within one turn.
- Still allowed (documented in `docs/CONTACT_FILTER_POLICY.md`): a negative lead-in sent as its own message, sarcasm
  without a marker or with an allowed emoji, a remark after the other person replies, misspellings in another word
  order, splits over more than 5 messages or 15 minutes, digits sent in the opposite order, vague wording.

## Still blocked or unverified

- PostgreSQL 17: not available on this machine (only 16.15); not tested.
- EAS live build verification, `EXPO_TOKEN` scope, GitHub branch protection: not verified (no credentials used).
- Staging ledger freshness: the ledger is from 2026-12-03; re-run it the same day before any staging change.
- Dependency advisories, unchanged by this branch: root `npm audit` reports cross-spawn 7.0.0-7.0.6 (GHSA-ghv9-86vm-4v8m,
  GHSA-m6qr-m48x-3xhh, rated critical, Windows-only, development dependency; `npm audit --omit=dev`: 0); the Android
  app reports 4 moderate minimatch advisories (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4), also with `--omit=dev`.
- Android wording: the website says Android 8.0 while `minSdkVersion` is 24 (Android 7.0).
- Stale `supabase db push` guidance in `docs/RENTMATE_STAGING_PLAN.md`.
- Chat sync: text messages are now stored in commit order per conversation (created_at under the lock), which removes
  one cause of catch-up gaps; system messages still use the transaction time, and the transient gaps were not
  re-tested.
