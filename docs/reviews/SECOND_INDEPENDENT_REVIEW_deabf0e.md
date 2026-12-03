# Second independent review of `deabf0e` (2026-12-03)

Reviewed in a fresh standalone clone from `rentmate-medium-fixes-deabf0e.bundle` (SHA-256
`72ba881c81a10dabe0cf20b4682d998cf2d3f70a969aff45c2301f6ae9be90a0`).

| Item                   | Value                                                                                                    |
| ---------------------- | -------------------------------------------------------------------------------------------------------- |
| Base                   | `753829961712e174830eb9f808fee9f09caf7c78`                                                               |
| Previous reviewed head | `95abcb31fc2cea54ea6582effd33ebb90ce69aeb`                                                               |
| Final                  | `deabf0e150c5e86de4e288e828c11f245990d314`                                                               |
| Commits                | 6 after `95abcb3`, 32 after the base, no merges; clean tree                                              |
| Recovery point         | tag `recovery/pre-second-review-fixes-deabf0e`, bundle `recovery-pre-second-review-fixes-deabf0e.bundle` |

## New medium findings

1. **Chat history can show a permanent gap.** `apps/web/src/market/bookingChatHistory.ts`: the first load (or any load
   without a watermark) merges the newest page into messages already held from sends or realtime without checking that
   they connect. The older-page cursor then starts from the oldest held message, before the gap. Evidence: 25 of
   2,000 random interleavings had gaps. Exact reproductions with page size 50 (an own send while loading, then 60
   messages; an empty chat, an own send, a drop, 60 missed messages) left 10 messages unreachable after scrolling to the
   top. Patching only that branch in a throwaway copy gave 2,000 of 2,000 consistent runs. Likelihood is low in
   practice, but the documented invariant was false.
2. **The v5 contact filter's in-app exemption can be gamed.** Any mention of the app anywhere exempted a direct-payment
   phrase. These passed under v5 (blocked by v4):
   - "pay me directly lol, through the app is a scam"
   - "Direct payment is better, through the app is expensive"
   - "I'll pay you outside, in the app fees are high"
   - "direct deal, in app costs extra"

   "I'm on tele, asha_r" also passed. Server and clients agreed on all 109 probe sentences.

3. **APK trust rests only on code review.** Editing the trust file and the manifest in one commit passes every gate:
   - no CODEOWNERS file, and the commits are unsigned;
   - the operator hash and the approved hash come from the same person;
   - nothing ties the hash to a build ID or commit;
   - the hash source is free text.

   No effect while both trust lists are empty.

4. **The missing staging migration ledger blocks any staging apply.** Staging history uses apply times, and
   `contact_guard_v2` sits under an alias. Re-applying it would first replace `private.contact_info` with the v2 rules.
   The order document did not forbid `supabase db push` or require transactional application.

## Low findings

- APK v3.1 key rotation is ignored.
- The Render staging web build command could not be read.
- With a release configured, a website build fails during a GitHub outage.
- Two pages call the expiry function on each load.
- The new chat index overlaps the existing one.
- Prices are read as phone numbers ("75,000 or 90,000", "Budget 75000 to 90000").
- The download section says "Android 8.0 or newer"; the minimum is API 24 (Android 7.0).
- Rolling back `20261203160000` before the apps breaks chat; this was undocumented.
- Unused Play helpers are still exported.
- The `--trust` option exists but is contained by the build gate.
- The CI rollback rehearsal takes 345 s inside a 15-minute job.
- Accepted trade-off: "Is direct booking available for Sunday?" is refused.
- Pre-existing gap: "wa pe aao" is not caught.

## Verified as sound

- Play is disabled on every path, and an alternate trust file is caught.
- The seven review examples send, including through the chat triggers.
- Splits, obfuscation and simultaneous sends are refused. v5 changes only `private.contact_info`, and its rollback
  restores v4 byte for byte.
- With the real realtime client against a fake server:
  - nothing loads before the join;
  - a server-side drop is caught up after the automatic rejoin;
  - a duplicate delivery appears once.
- Rollbacks change only functions and an index.
- No secrets, binaries, out-of-scope files or weakened checks.

## Tests at `deabf0e`

| Check                                                       | Result                                                                                        |
| ----------------------------------------------------------- | --------------------------------------------------------------------------------------------- |
| Root check                                                  | PASSED                                                                                        |
| API tests                                                   | PASSED: 239                                                                                   |
| Web tests                                                   | PASSED: 439                                                                                   |
| APK verifier                                                | PASSED: 28                                                                                    |
| Database suites                                             | PASSED: 50 suites, 1,176 checks; the four new or changed suites passed 25 of 25 repeated runs |
| Rollback rehearsal                                          | PASSED: 38 stages, 1,857 re-runs, 345 s                                                       |
| Concurrency                                                 | PASSED: 16                                                                                    |
| Hooks                                                       | PASSED: 21                                                                                    |
| Mobile                                                      | PASSED: 151 tests; export, native and secret checks                                           |
| Randomised chat interleavings                               | FAILED: 1,975 of 2,000                                                                        |
| Contact attack corpus                                       | FAILED: 45 of 51 refused                                                                      |
| Mobile dependency audit                                     | FAILED: 4 moderate (`minimatch` in Expo tooling)                                              |
| Devices, browsers, staging, Render build settings, real APK | BLOCKED                                                                                       |

Recommendation at the time: safe for another review once findings 1–3 are fixed and the ledger exists; not safe for a
staging rehearsal.
