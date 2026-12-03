# Third independent review of `2b59341`

Date: 2026-12-04 (IST). Reviewer: Claude, in a new standalone clone (`/home/claude/review3-2b59341`) built only from
the base commit and the bundles. Nothing was fixed during the review.

## Identity

| Item                    | Value                                                                                                                                                    |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Bundle                  | `out/rentmate-second-review-fixes-2b59341.bundle`, sha256 `5e1b83b5b299062e45b422df7a795748758ed2cf23e8c4f9e208d6251bf1e77a`, verifies, `git fsck` clean |
| Base                    | `753829961712e174830eb9f808fee9f09caf7c78` (equals GitHub `feat/platform-completion`)                                                                    |
| Previous head           | `deabf0e150c5e86de4e288e828c11f245990d314`                                                                                                               |
| Final                   | `2b59341bb26de6659998b29f7fa21da1d9282121` (as expected)                                                                                                 |
| Commits after `deabf0e` | **5, not the expected 4**: `5f19e0f` (second review report), `62a81b5`, `e1355ec`, `bd83049`, `2b59341`. All unsigned.                                   |

## Findings

### Medium

- **M1. Contact filter v6: negative remarks about the app still create an exemption.** v6 judged a "negative remark"
  from a fixed word list after the in-app wording. 20 new rewordings were allowed, identically by the app mirror and
  by the database, for example "direct payment through the app is way too expensive", "direct payment through the app
  is not safe", "direct payment through the app sucks" and "direct payment through the app? nope" (all 20:
  `docs/reviews/evidence/third-review-contact-probes.json`, `review20`). The requirement "negative statements about the
  app must not create an exemption" was not met.
- **M2. Rollback documentation was inaccurate.** `docs/DEPLOYMENT_MIGRATION_ORDER.md` said migrations 1-14 roll back
  "with their own scripts"; six have none (`20261129170000_scoped_profile_creation`, `20261130100000_disable_demo_mode`,
  `20261130110000_push_device_registry`, `20261130120000_push_device_account_switch`,
  `20261201110000_meeting_place_coordinate_retention`, `20261202100000_contact_guard_v3_false_positives`). It also said
  every rollback script runs in `begin` ... `commit`; `20261203_my_verification_progress.rollback.sql` is a single
  `drop function` statement without them (atomic on its own).
- **M3. GitHub branch protection does not exist, and the protection document targets the wrong branch.** Checked
  read-only through GitHub's public, unauthenticated API: `main` reports `protected: false` and no rules, and holds only
  the "Initial commit" (`b34bf5b`, no `.github`). The default branch is `feature/rentmate-conversion`; its only rules
  (ruleset 27708840) are `deletion` and `non_fast_forward`. No remote branch has a CODEOWNERS file.
  `docs/RELEASE_PROTECTION.md` honestly says NOT VERIFIED, but its rules, release procedure and the source-commit
  check assume `main`. Blocks a public APK release, not staging.

### Low

- **L1. Chat: transient gaps.** The final state is gap-free (3,000 independent cases, 0 final gaps), but 2,517 of 3,000
  cases showed a visible gap at some step: a live message shown before the catch-up read returns, and own sends shown
  past unseen messages while realtime is down (there is no polling; it heals at the next resume). The documentation
  says "always gap-free" and the 2,000-case test checks only the settled state.
- **L2. EAS query shape unverified.** `eas.mjs` asks for `project { ... on App }`; current eas-cli's `BuildFragment`
  uses `app { id name slug ownerAccount { id name } }` (older versions had `project`). It prefers
  `artifacts.applicationArchiveUrl` over `buildUrl`. Either mismatch fails closed, but neither was run against the live
  API.
- **L3. Staging ledger hash method is weaker than needed.** It compares MD5 with all whitespace removed (could hide a
  change inside a string literal or regular expression). This review re-queried staging read-only: 28 rows are
  byte-identical to their files, 17 rows and the `contact_guard_v2` alias are identical once leading/trailing
  whitespace is trimmed, and the no-show row's tail is identical trimmed. The access was SELECT-only over a session
  that is not read-only (`transaction_read_only = off`).
- **L4.** `docs/RENTMATE_STAGING_PLAN.md` line 81 still recommends `supabase db push`.
- **L5. `EXPO_TOKEN` handling underspecified**: no requirement for a read-only (Viewer) robot token, the website build
  needs it once a release exists, and neither secret-bundle check lists it.
- **L6.** The source-commit check only requires an ancestor of the local checkout's `HEAD`, not of a protected branch.

## Checks run by the review (all passed)

Policy (817 files), format, lint, typecheck; API 239, web 455 (including the 2,000-case chat test and the contact
tests), mobile 151 plus typecheck, lint, native config, Android export and bundle secrets; APK verifier 43; database
51 suites; rollback rehearsal (exit 0); concurrency 16/16; hooks 21/21; website build ("coming soon") and 17 server
secrets absent. Client/server parity: 264 unique texts, 0 differences; 51 attacks, 0 allowed. v6 rollback restores
every function definition, grant and setting. The documented `psql --single-transaction` recipe was run on a
throwaway local database and behaves as documented, including the `disable_demo_mode` exception.

Simulated only: EAS verification and the 43 APK tests. Live, read-only: staging migration history, GitHub public API,
git refs. Blocked: live authenticated EAS (api.expo.dev unreachable, no token); GitHub permissions and private
ruleset settings (API 403 without credentials).

Recommendation at review time: **not safe for staging rehearsal** until M1 and M2 are fixed.

## Fixed in `fix/third-review-2b59341`

M1 (contact guard version 7) and M2 (rollback inventory and documentation, with a test). Everything below is recorded,
not fixed, in that branch.

## Recorded, not fixed

- **GitHub branch protection unverified (M3).** Nothing on GitHub enforces review, signed commits or status checks;
  `main` is an empty initial commit and work lives on other branches. Before any public release: decide which branch
  is the release branch, apply the rulesets in `docs/RELEASE_PROTECTION.md` to it, push CODEOWNERS there, and record
  the verification commands' output. Do not claim protection until then.
- **EAS live verification blocked (L2).** Safe steps for a real test: create an Expo robot with the Viewer role on
  `shivaaye-technologies`; keep its token only in the operator's shell or a CI secret; from a network that reaches
  api.expo.dev, confirm the `Build` fields (`project` vs `app`, artifact URLs) against one existing build; run
  `easBuildEvidence` (not `verify.mjs --out`) against an internal build with a temporary trust copy outside the
  repository; confirm a wrong build ID and a revoked token fail; revoke the token. No signing, publication or manifest
  change.
- **Chat transient gaps (L1).** Correct when settled; brief gaps are visible while a catch-up read is outstanding or
  realtime is down. Either hold live messages newer than the watermark until catch-up completes and add a slow poll
  while realtime is down, or change the documentation from "always" to "once synced".
- **Staging ledger freshness (L3).** `docs/STAGING_MIGRATION_LEDGER.md` is a snapshot from 2026-12-03 17:48 UTC. Before
  any staging change, re-run its queries the same day, compare byte-exact (trimmed) hashes, not only
  whitespace-stripped ones, and update the ledger; a manual change outside migrations would not appear in it.
- **`EXPO_TOKEN` (L5).** Require a Viewer-role robot token; never commit, print or bundle it; provide it to the website
  build only when a release is in the manifest; add it to both secret-bundle checks.
- **Dependencies.**
  - `cross-spawn` 7.0.6 (GHSA-ghv9-86vm-4v8m, critical): development-only, through `eslint` 9.39.5 (`lib/cli.js`,
    `lib/shared/runtime-info.js`); the flaw needs Windows batch-file spawning with attacker input; CI is Linux; not in
    any shipped bundle; `npm audit --omit=dev` reports 0. A non-breaking 7.1.2 exists; an unapplied lockfile patch is in
    `out/rentmate-cross-spawn-lockfile.patch`.
  - `minimatch` 10.2.6 (GHSA-g3hv-75wg-m249, GHSA-c859-jr93-m5j4, moderate), the cause of all four mobile findings:
    `expo@58.0.26` -> `@expo/fingerprint@0.21.10` -> `minimatch@10.2.6`; `@config-plugins/react-native-webrtc` and
    `expo` are listed only as dependents. Used at build time on the project's own patterns; `escape()` is not used; not
    in the exported Android bundle (0 files). npm's only fix is a downgrade to Expo 52 (rejected). Option: an override
    to `minimatch` >= 11.0.8 for `@expo/fingerprint`, after testing fingerprinting and builds.
- **Android minimum-version wording.** The website says "Android 8.0 or newer"
  (`apps/web/src/components/AndroidDownload.tsx`) while `minSdkVersion` is 24 (Android 7.0) in
  `apps/mobile/app.config.ts` and the Android docs. One of the two must change to match the other.
  `docs/PLAY_STORE_READINESS.md` also says Play requires targetSdk 35+, while `docs/RENTMATE_ANDROID_PLAN.md` says 36
  since 2026-08-31.
- **Commit count and signatures.** The reviewed range had 5 commits, not 4, and none is signed; a future
  "require signed commits" rule would refuse them unless merged as GitHub-signed squash commits.
- **Other lows (L4, L6).** `RENTMATE_STAGING_PLAN.md` still recommends `db push`; the source-commit check is relative to
  the local `HEAD`.

## Correction found while fixing M2

The audit for the M2 fix (`docs/DEPLOYMENT_MIGRATION_ORDER.md`, "Rollback inventory and order", checked by
`apps/web/src/deploymentOrder.test.ts`) corrected two details of M2 above:

- `20261201110000_meeting_place_coordinate_retention` **does** have a rollback: `20261201_booking_meeting_place.rollback.sql`
  undoes `20261201100000` and `20261201110000` together (its first line names both). Five migrations from the
  baseline lack a script, not six: `scoped_profile_creation`, `disable_demo_mode`, `push_device_registry`,
  `push_device_account_switch` and `contact_guard_v3_false_positives` (plus the `contact_guard_v2` alias, already on
  staging and never rolled back).
- Nine rollback scripts, not one, have no `begin;`/`commit;` of their own (`booking_meeting_place`,
  `no_show_respects_meetup_evidence_forward`, `verification_and_companion_eligibility`, `earnings_ledgers_and_gifts`,
  `companion_withdrawals`, `concurrency_hardening`, `web_token_payments`, `audit_fixes`, `my_verification_progress`).
  Only `my_verification_progress` is a single statement. The documentation now runs those scripts with
  `--single-transaction` together with the migration-history row deletion.
