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
- `approvedReleases`: one entry per approved release, with `versionName`, `versionCode`, `channel` (`apk`),
  `apkSha256`, `approvedBy`, `approvedAt` and `hashSource`. **Empty until the founder approves a release.**
  - The hash must be recorded from a trusted build record, for example the CI or EAS build output for that exact
    build. `hashSource` says where it came from.
  - A hash taken from the GitHub release asset is refused: the asset cannot vouch for itself.
  - The entry is added in a reviewed commit, separate from the release upload.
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

The approved hash (trust file), the operator's `--expect-sha256` and the file's actual SHA-256 must all be equal. A
computed hash alone proves nothing: it only says which file this is, not that it is the approved release.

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
| Check                  | What it verifies                                                                                                                                                               |
| ---                    | ---                                                                                                                                                                            |
| `release_metadata`     | versionName (x.y.z), versionCode, channel and URL are given.                                                                                                                   |
| `channel_supported`    | The channel is `apk`. Google Play is refused (see above).                                                                                                                      |
| `trust_configured`     | The trust file names at least one approved certificate, and none of them is in `neverTrust`.                                                                                   |
| `approved_release`     | Exactly one complete approval for this versionName and versionCode, with a well-formed hash, an approver, and a hash source that is not the release asset.                     |
| `apk_present`          | The exact APK file was supplied.                                                                                                                                               |
| `apk_sha256`           | `--expect-sha256` is given and well formed, equals the approved hash, and the file's actual SHA-256 equals both. Missing, malformed or different: fail.                        |
| `signature_valid`      | A full APK Signature Scheme v3/v2 check: the signature, every content digest recomputed over the whole file, exactly one signer, and the certificate bound to the signing key. |
| `signer_trusted`       | The signer certificate SHA-256 is in `trustedCertSha256` and not in `neverTrust`.                                                                                              |
| `package_id`           | The binary AndroidManifest package is exactly `com.shivaayetechnologies.rentmate`.                                                                                             |
| `version_name`/`_code` | Both equal the intended release.                                                                                                                                               |
| `official_url`         | A release asset of the trusted GitHub repo tagged `v<versionName>`. Internal-looking names are refused.                                                                        |
| `publicly_available`   | The asset is downloaded anonymously and must be byte-identical to the verified APK.                                                                                            |

The manifest records the APK SHA-256 and size, the signer certificate, the signature scheme, the versions, the URL,
the SHA-256 of the trust file and the check results. Anyone can re-run the tool on the same APK to reproduce it.

## Build-time re-check

The website build (`apps/web` `npm run build`) first runs `scripts/android-release/check-web-manifest.mjs`:

- **No release in the manifest:** the build continues, and the site shows "coming soon".
- **A release in the manifest:** the build fails unless all of the following hold:
  - the manifest still matches the current trust file;
  - the signer is still trusted;
  - every check passed;
  - the release is still approved in the trust file with the same SHA-256;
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
- the build-gate re-checks.

The test APKs are built and signed in memory, with keys created by `openssl` at test time. The ZIP, manifest and
signing-block layout of the fixtures was cross-checked with Androguard 4.1.4.

**Before the first public release, also run the tool once on the real release APK, next to `apksigner verify
--print-certs`, and confirm both report the same certificate.**
