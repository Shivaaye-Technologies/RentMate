# Release protection (GitHub rulesets)

> **Status: NOT VERIFIED. Not known to be active.** The settings below are the _required_ configuration. They could not
> be configured or read from the session that wrote this document: the GitHub API answered
> `403 GitHub access to this repository is not enabled for this session` for `Shivaaye-Technologies/RentMate`. Until a
> repository admin applies them and the verification commands at the end return the expected values, treat `main` as
> **unprotected**: the release trust file and the website manifest can be changed by anyone with write access, without
> review.

The public Android release is trusted because of three files: `release/android-release-trust.json` (approved signer
certificates, approved releases, the EAS project and its allowed profiles), `apps/web/src/androidRelease.manifest.json`
(the only source of a download link) and the code that checks them (`scripts/android-release/`,
`apps/web/src/androidRelease.ts`). Verification code cannot protect the file it reads: if anyone can push a new trust
file, they can approve their own build. The protection therefore has to come from GitHub.

## `.github/CODEOWNERS`

Names `@souravsingh80000-design` (the account that authored this repository's commits) as owner of:

- `/release/`
- `/apps/web/src/androidRelease.manifest.json`, `/apps/web/src/androidRelease.ts`,
  `/apps/web/src/components/AndroidDownload.tsx`
- `/scripts/android-release/`
- `/apps/mobile/eas.json`, `/.github/workflows/`
- `/.github/CODEOWNERS`, `/docs/RELEASE_PROTECTION.md`, `/docs/ANDROID_RELEASE_VERIFICATION.md`

CODEOWNERS only requests reviews. It enforces nothing unless the ruleset below requires code-owner review, and GitHub
ignores an owner who lacks write access. Whether this account has write access was **not verified**. If releases are
owned by another account or a team (for example `@Shivaaye-Technologies/release`), change the file in a reviewed pull
request.

## Required branch ruleset for `main`

Repository → Settings → Rules → Rulesets → New branch ruleset. Target: `main` (Include default branch). Enforcement:
**Active**. Bypass list: **empty** (no role, team or app may bypass, including admins).

| Rule                                                               | Required setting                                           | Why                                                                                                                                          |
| ------------------------------------------------------------------ | ---------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Restrict deletions                                                 | On                                                         | `main` cannot be deleted and recreated.                                                                                                      |
| Block force pushes                                                 | On                                                         | History, including approvals, cannot be rewritten.                                                                                           |
| Require linear history                                             | On                                                         | Each change to the trust file is one reviewable commit.                                                                                      |
| Require signed commits                                             | On                                                         | Every commit on `main`, including the one that adds a release approval, carries a verified signature. This is the "signed release approval". |
| Require a pull request before merging                              | On                                                         | No direct pushes.                                                                                                                            |
| └ Required approvals                                               | **1 or more**                                              | At least one independent reviewer.                                                                                                           |
| └ Dismiss stale pull request approvals when new commits are pushed | On                                                         | An approval covers the exact content that merges.                                                                                            |
| └ Require review from Code Owners                                  | On                                                         | Changes to the paths in CODEOWNERS need the owner's review.                                                                                  |
| └ Require approval of the most recent reviewable push              | On                                                         | The person who pushed last cannot be the approver: the review is independent of the author.                                                  |
| └ Require conversation resolution before merging                   | On                                                         | Review comments are not silently skipped.                                                                                                    |
| Require status checks to pass                                      | On, "Require branches to be up to date" on                 | The verifier's own tests run on the merged result.                                                                                           |
| └ Required checks                                                  | `check` and `browser` (jobs of `.github/workflows/ci.yml`) | `check` runs `npm test`, which includes `test:apk` (the release verifier) and the website build gate.                                        |

**Independent review needs two people.** With "Require approval of the most recent reviewable push" on, the founder
cannot approve their own pull request. A second person (or a team) with write access must review release-trust
changes. If there is only one maintainer, this rule cannot be satisfied, and a release approval cannot be made
independently: say so rather than weakening the rule.

## Required tag ruleset for releases

New tag ruleset. Target: `v*`. Enforcement: **Active**. Bypass list: only the release maintainers (not "Everyone",
not GitHub Apps that build untrusted code).

| Rule                   | Required setting |
| ---------------------- | ---------------- |
| Restrict creations     | On               |
| Restrict updates       | On               |
| Restrict deletions     | On               |
| Require signed commits | On               |

GitHub release assets for an existing tag can be replaced by anyone with write access. The website build re-downloads
the asset and compares it byte for byte with the verified APK (`check-web-manifest.mjs`), so a replaced asset fails
the build; it does not stop the replaced file being served to people who download it directly from GitHub. Keep
write access limited to release maintainers.

## Release approval procedure (once protection is active)

1. EAS builds the release APK from `main` with a profile listed in `eas.allowedProfiles` (none today: adding one is a
   reviewed change to `apps/mobile/eas.json` and the trust file).
2. The approver opens a pull request that adds one `approvedReleases` entry with the EAS build ID, the commit EAS
   built, EAS's artifact SHA-256, the package, version, versionCode, signing certificate, their name and the date. The
   commit is signed.
3. A second person reviews it (code-owner review), checking the values against the EAS build page.
4. After merge, `npm run release:verify-android` (with `EXPO_TOKEN` in the environment) checks the approval against
   EAS's own record and artifact, the local APK, the GitHub asset and git, and writes the website manifest only if
   everything matches. The manifest change goes through the same review.

## Verification commands (run by a repository admin)

```bash
# Rulesets that apply to main and to v* tags (expect the rules above, enforcement "active", empty bypass list for main)
gh api repos/Shivaaye-Technologies/RentMate/rulesets --jq '.[] | {id, name, target, enforcement}'
gh api repos/Shivaaye-Technologies/RentMate/rulesets/<id>
gh api repos/Shivaaye-Technologies/RentMate/rules/branches/main
# Classic branch protection, if used instead of rulesets
gh api repos/Shivaaye-Technologies/RentMate/branches/main/protection
# CODEOWNERS is valid and the owner has write access (expect no errors; permission "write", "maintain" or "admin")
gh api repos/Shivaaye-Technologies/RentMate/codeowners/errors
gh api repos/Shivaaye-Technologies/RentMate/collaborators/souravsingh80000-design/permission --jq .permission
```

Record the output (date, who ran it) in this file and change the status line at the top only after those commands
show the settings above.
