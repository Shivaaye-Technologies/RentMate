# Android public release verification

The website's "RentMate for Android" section shows a download link **only** from
`apps/web/src/androidRelease.manifest.json`, and only when that manifest was produced by
`scripts/android-release/verify.mjs` and passes the build-time re-check. There is no environment variable or flag that
can turn a link on. Today the manifest is `{"schema":1,"release":null}`, so the site says "Android app coming soon".

## Trusted values (`release/android-release-trust.json`)

Reviewed like code. It holds only public data:

- `package`: `com.shivaayetechnologies.rentmate`.
- `trustedCertSha256`: the SHA-256 of the approved **public release** signer certificate. **Empty until the founder
  approves one.**
- `approvedReleases`: one entry per approved release, with exactly these fields: `package`, `versionName`,
  `versionCode`, `channel` (`apk`), `easBuildId` (the EAS build UUID), `gitCommit` (the 40-hex commit EAS built),
  `apkSha256` (SHA-256 of EAS's artifact), `signingCertSha256`, `approvedBy` and `approvedAt` (ISO date). **Empty
  until the founder approves a release.**
  - These values are not trusted on their own. `verify.mjs` fetches EAS's own record of `easBuildId` and EAS's own
    copy of the artifact, and every value must match (see `eas_build_record` below).
  - Free-text evidence (the old `hashSource` field, or any other extra field) is refused.
  - The entry is added in a reviewed, signed commit, separate from the release upload (CODEOWNERS and
    `docs/RELEASE_PROTECTION.md`).
- `eas`: RentMate's EAS project (`accountName` `shivaaye-technologies`, `projectId`
  `8b134aa5-6f2c-4741-90d9-05d03dae3662`, `projectSlug` `rentmate`; a test pins these to `apps/mobile/app.config.ts`),
  `allowedProfiles` (the EAS build profiles that may produce a public release) and `neverTrustProfiles`
  (`development`, `preview`, `staging` and their capitalised forms, refused even if listed as allowed).
  **`allowedProfiles` is empty:** no profile in `apps/mobile/eas.json` builds a releasable APK today (`production`
  builds an app bundle, the others are internal). Adding a dedicated release-APK profile is a reviewed change.
- `neverTrust`: certificates that may never sign a public release. These are the EAS keystore used for internal
  development, staging and preview builds, and React Native's public debug key.
- `github`: the only repository whose release assets may be linked.

Never put a keystore, private key or password in the repository.

## Verifying a release

```bash
npm run release:verify-android -- --apk app-release.apk --version-name 1.0.0 --version-code 5 \
  --channel apk --expect-sha256 <SHA-256 from the trusted build record> \
  --url https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk \
  --out apps/web/src/androidRelease.manifest.json
```

The approved hash (trust file), the operator's `--expect-sha256`, the file's actual SHA-256 and the SHA-256 of EAS's
own artifact for the approved build must all be equal. A computed hash alone proves nothing: it only says which file
this is, not that it is the approved release.

### Independent EAS evidence

`EXPO_TOKEN` must be set in the environment (never in the repository; it is sent only as an `Authorization` header to
`https://api.expo.dev/graphql` and never printed). `scripts/android-release/eas.mjs` asks EAS for the build named by
`easBuildId` and requires:

- the record's `id` is that build ID, `status` is `FINISHED` and `platform` is `ANDROID`;
- the build belongs to the EAS project, slug and owner named in the trust file;
- `buildProfile` is in `eas.allowedProfiles` and not in `eas.neverTrustProfiles`;
- `appVersion` and `appBuildVersion` equal the release's versionName and versionCode;
- `gitCommitHash` equals the approval's `gitCommit`;
- EAS's artifact URL is on `expo.dev`, and the downloaded artifact has the approved SHA-256, the approved signing
  certificate and the release's version.

No token, a refused token (401/403), a GraphQL error, an unknown build, an unreachable API, an endpoint other than
`https://api.expo.dev`, or any mismatch fails the check. The GraphQL field names follow the public EAS schema used by
`.github/workflows/android-eas-signed-apk.yml`; **they have not been exercised against the live API from this
repository's tests** (the API was not reachable from the environment where this was written). Before the first public
release, run the tool once with a real token and confirm the record is read.

The source commit must also exist in the local checkout and be an ancestor of `HEAD` (`git merge-base --is-ancestor`),
so a commit from an unmerged branch or a fork is refused. Run the tool from an up-to-date checkout of `main`.

### Google Play links are disabled

Google re-signs a Play app with its app-signing key and delivers device-specific split APKs from an app bundle. Their
bytes cannot be downloaded and compared with the verified file without a Play developer account, so a public listing
cannot be proven to serve the verified release. The tool, the build gate and the website therefore refuse the Play
channel, even for RentMate's own listing, and the site keeps showing "coming soon" or the verified GitHub APK. Turning
Play links on needs a separate, reviewed design, for example checking Play Console's app-signing certificate and
release history through the Play Developer API with a service account kept outside the repository.

Every check must pass, otherwise nothing is written (fails closed):

| Check                  | What it verifies                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `release_metadata`     | versionName (x.y.z), versionCode, channel and URL are given.                                                                                                                   |
| `channel_supported`    | The channel is `apk`. Google Play is refused (see above).                                                                                                                      |
| `trust_configured`     | The trust file names at least one approved certificate, and none of them is in `neverTrust`.                                                                                   |
| `approved_release`     | Exactly one complete approval for this versionName and versionCode, with only the structured fields listed above, all well formed.                                             |
| `apk_present`          | The exact APK file was supplied.                                                                                                                                               |
| `apk_sha256`           | `--expect-sha256` is given and well formed, equals the approved hash, and the file's actual SHA-256 equals both. Missing, malformed or different: fail.                        |
| `signature_valid`      | A full APK Signature Scheme v3/v2 check: the signature, every content digest recomputed over the whole file, exactly one signer, and the certificate bound to the signing key. |
| `signer_trusted`       | The signer certificate SHA-256 is in `trustedCertSha256`, not in `neverTrust`, and equals the approval's `signingCertSha256`.                                                  |
| `package_id`           | The binary AndroidManifest package is exactly `com.shivaayetechnologies.rentmate`.                                                                                             |
| `version_name`/`_code` | Both equal the intended release.                                                                                                                                               |
| `official_url`         | A release asset of the trusted GitHub repo tagged `v<versionName>`. Internal-looking names are refused.                                                                        |
| `publicly_available`   | The asset is downloaded anonymously and must be byte-identical to the verified APK.                                                                                            |
| `eas_build_record`     | EAS's own record and artifact for `easBuildId` match the approval (see "Independent EAS evidence"). Missing or unauthenticated evidence: fail.                                 |
| `source_commit`        | The approved commit exists in the local repository and is in the checked-out history.                                                                                          |

The manifest records the APK SHA-256 and size, the signer certificate, the signature scheme, the versions, the URL,
the EAS build ID and profile, the source commit, the SHA-256 of EAS's artifact, the approver and approval date, the
SHA-256 of the trust file and the check results. Anyone can re-run the tool on the same APK to reproduce it.

## Build-time re-check

The website build (`apps/web` `npm run build`) first runs `scripts/android-release/check-web-manifest.mjs`:

- **No release in the manifest:** the build continues, and the site shows "coming soon".
- **A release in the manifest:** the build fails unless all of the following hold:
  - the manifest still matches the current trust file;
  - the signer is still trusted;
  - every check passed;
  - the release is still approved in the trust file with the same SHA-256, EAS build ID, source commit and signing
    certificate, and at least one EAS profile is approved;
  - EAS's record and artifact for that build still match the approval. This needs `EXPO_TOKEN` in the website build
    environment **only when a release is in the manifest**; without it the build fails;
  - the channel is `apk` (Play manifests are refused);
  - the live URL still serves the same verified APK (the GitHub asset is downloaded and fully re-verified).

A hand-edited manifest, a changed trust file, or a file swapped at the URL therefore cannot publish a link.

`scripts/apk-signing-cert.mjs` only prints certificates and is not a release check.

## Tests

`npm run test:apk` covers:

- a genuine release (v2/RSA and v3/ECDSA);
- tampered bytes;
- a re-used signing block;
- a corrupted signature;
- a trusted certificate attached to another key;
- an untrusted signer;
- the never-trust keys;
- the empty trust file;
- a wrong package id;
- a wrong version or versionCode;
- a missing, malformed or wrong expected hash;
- no approved release, an approval for another file, an operator hash that disagrees with the approval, an approved
  hash taken from the release asset, and incomplete, malformed or duplicate approvals;
- Google Play channels, for RentMate's own listing and for unrelated ones;
- unreachable verification sources (404, 500, timeout, no network) and a different file at the release URL;
- missing metadata;
- unsigned, multi-signer and duplicate-entry APKs;
- an unreachable, missing or different published file;
- unofficial URLs;
- the build-gate re-checks;
- EAS evidence: missing client, no or empty token, 401/403/500, GraphQL errors, unknown build, network failure,
  endpoints other than `https://api.expo.dev`, artifact hosts other than `expo.dev`; wrong build ID (unknown, or a
  record of another build); wrong commit (EAS built another, not in the repository, not in the checked-out history,
  no git); wrong artifact (another file, another signer, none, not downloadable, approval naming another
  certificate); unfinished, iOS, other-project, other-owner and non-approved-profile builds, internal profiles listed
  as allowed, and an empty `allowedProfiles`; missing approvals and each missing approval field;
- modified trust files (hash change, edited build ID or commit, free-text fields, emptied lists) and altered manifests
  (build ID, commit, EAS artifact hash, certificate, missing or failed checks), and the build-time EAS re-check.

The test APKs are built and signed in memory, with keys created by `openssl` at test time. The ZIP, manifest and
signing-block layout of the fixtures was cross-checked with Androguard 4.1.4.

**Before the first public release, also run the tool once on the real release APK, next to `apksigner verify
--print-certs`, and confirm both report the same certificate.**
