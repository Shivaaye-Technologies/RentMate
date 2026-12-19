# Independent review of `95abcb3` (2026-12-03)

Reviewed in a standalone clone from `rentmate-release-review-95abcb3.bundle`.

| Item           | Value                                                                                      |
| -------------- | ------------------------------------------------------------------------------------------ |
| Base           | `753829961712e174830eb9f808fee9f09caf7c78`                                                 |
| Final          | `95abcb31fc2cea54ea6582effd33ebb90ce69aeb`                                                 |
| Commits        | 26, no merges; 88 files changed (50 added, 38 modified)                                    |
| Recovery point | tag `recovery/pre-medium-fixes-95abcb3`, bundle `recovery-pre-medium-fixes-95abcb3.bundle` |

## Findings

No high-severity findings.

### Medium

| #   | Finding                                                                                                                                                                                                                                                                                                                                                          | Evidence                                                                                                                                                                                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| M1  | **The APK hash is not compared with a trusted value.** `--expect-sha256` is optional, so the `apk_sha256` check records the computed hash and passes.                                                                                                                                                                                                            | The repository's own "genuine release" test passes with no expected hash.                                                                                                                                                                                       |
| M2  | **A Play release is not tied to what Play distributes.** The Play path passes on any public listing page that names the package; nothing binds the verified APK to the build Play serves. With Play App Signing, Play re-signs the app with Google's key, so the certificate trust does not match. Play distributes app bundles, which the tool does not accept. | Probe: a Play release passed every check with an unrelated local APK.                                                                                                                                                                                           |
| M3  | **The v4 contact filter blocks ordinary messages**, on the server and in both apps.                                                                                                                                                                                                                                                                              | Refused: "Is direct payment through the app safe?", "Can I do a direct booking through the app?", "add me on the booking please", "follow me on the map, I'm at gate 3", "Saw it on tele last night", "snap me a photo of the menu", "This is a personal chat". |
| M4  | **Live chat can miss messages.** Neither app waits for the realtime subscription before loading, neither catches up after a dropped connection or an Android resume, and the paging function has no newer-than mode.                                                                                                                                             | `.subscribe()` is not awaited; no reconnect, foreground or visibility handling.                                                                                                                                                                                 |
| M5  | **The deployment order is undocumented.** Both apps' booking chats depend on `booking_messages_page` (`20261203160000`) with no fallback; the staging plan stops at `20261203140000`.                                                                                                                                                                            | `docs/RENTMATE_FULL_APP_AUDIT.md`                                                                                                                                                                                                                               |

### Low

- Only the strongest signature scheme is verified, and the v3.1 rotation block is ignored. v1 is not needed: the app's minimum is API 24.
- The in-browser download gate relies on the pre-build check for live re-verification.
- With a release configured, a website build fails if GitHub or Play is unreachable (fail-closed by design).
- The website calls the expiry function on each bookings page load.
- The new chat index overlaps the existing `(booking_id, created_at)` index.
- "75,000 or 90,000" is read as a phone number. This predates v4.
- The six uncommitted files found on resume (all in `1b75443`) were written by an interrupted run and reviewed only afterwards.

## Test results at `95abcb3`

| Check                           | Result                                                                        |
| ------------------------------- | ----------------------------------------------------------------------------- |
| Root check                      | PASSED                                                                        |
| API tests                       | PASSED: 239 in 18 files                                                       |
| Web tests                       | PASSED: 412 in 41 files                                                       |
| Database suites                 | PASSED: 48 suites, 1,158 checks                                               |
| APK verification tests          | PASSED: 19                                                                    |
| Rollback rehearsal              | PASSED: 36 stages                                                             |
| Concurrency (PostgreSQL 16)     | PASSED: 16; without `20261203170000` the race test fails, as it should        |
| Hooks                           | PASSED: 21                                                                    |
| Mobile typecheck, ESLint, tests | PASSED: 150 tests in 21 files                                                 |
| Android export                  | PASSED: 1,537 modules                                                         |
| Mobile dependency audit         | FAILED: 4 moderate, all from `minimatch` 10.2.6 pinned by `@expo/fingerprint` |
| Real devices, browsers, staging | BLOCKED                                                                       |
