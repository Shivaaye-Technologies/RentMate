# Android public release verification

The website's "RentMate for Android" section shows a download link **only** from
`apps/web/src/androidRelease.manifest.json`, and only when that manifest was produced by
`scripts/android-release/verify.mjs` and passes the build-time re-check. There is no environment variable or flag that
can turn a link on. Today the manifest is `{"schema":1,"release":null}`, so the site says "Android app coming soon".

## Trusted values (`release/android-release-trust.json`)

Reviewed like code. It holds only public data:

- `package`: `com.shivaayetechnologies.rentmate`.
- `trustedCertSha256`: the SHA-256 of the approved **public release** signer certificate. For Google Play this is the
  app-signing certificate shown in Play Console → Setup → App signing. **Empty until the founder approves one.**
- `neverTrust`: certificates that may never sign a public release. These are the EAS keystore used for internal
  development, staging and preview builds, and React Native's public debug key.
- `github`: the only repository whose release assets may be linked.

Never put a keystore, private key or password in the repository.

## Verifying a release

```bash
npm run release:verify-android -- --apk app-release.apk --version-name 1.0.0 --version-code 5 \
  --channel apk \
  --url https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk \
  --out apps/web/src/androidRelease.manifest.json
# or, for the Play listing:  --channel play   (URL defaults to the official listing)
```

Every check must pass, otherwise nothing is written (fails closed):

| Check                  | What it verifies                                                                                                                                                               |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `release_metadata`     | versionName (x.y.z), versionCode, channel and URL are given.                                                                                                                   |
| `trust_configured`     | The trust file names at least one approved certificate, and none of them is in `neverTrust`.                                                                                   |
| `apk_present`          | The exact APK file was supplied.                                                                                                                                               |
| `apk_sha256`           | Its SHA-256 is computed, and it must equal `--expect-sha256` when that is given.                                                                                               |
| `signature_valid`      | A full APK Signature Scheme v3/v2 check: the signature, every content digest recomputed over the whole file, exactly one signer, and the certificate bound to the signing key. |
| `signer_trusted`       | The signer certificate SHA-256 is in `trustedCertSha256` and not in `neverTrust`.                                                                                              |
| `package_id`           | The binary AndroidManifest package is exactly `com.shivaayetechnologies.rentmate`.                                                                                             |
| `version_name`/`_code` | Both equal the intended release.                                                                                                                                               |
| `official_url`         | Either the Play listing of the package, or a release asset of the trusted GitHub repo tagged `v<versionName>`. Internal-looking names are refused.                             |
| `publicly_available`   | A GitHub asset is downloaded anonymously and must be byte-identical to the verified APK. A Play listing must be public (HTTP 200, showing the package).                        |

The manifest records the APK SHA-256 and size, the signer certificate, the signature scheme, the versions, the URL,
the SHA-256 of the trust file and the check results. Anyone can re-run the tool on the same APK to reproduce it.

## Build-time re-check

The website build (`apps/web` `npm run build`) first runs `scripts/android-release/check-web-manifest.mjs`:

- **No release in the manifest:** the build continues, and the site shows "coming soon".
- **A release in the manifest:** the build fails unless all of the following hold:
  - the manifest still matches the current trust file;
  - the signer is still trusted;
  - every check passed;
  - the live URL still serves the same verified APK (a GitHub asset is downloaded and fully re-verified) or the Play listing is still public.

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
- a wrong expected hash;
- missing metadata;
- unsigned, multi-signer and duplicate-entry APKs;
- an unreachable, missing or different published file;
- unofficial URLs;
- non-public Play listings;
- the build-gate re-checks.

The test APKs are built and signed in memory, with keys created by `openssl` at test time. The ZIP, manifest and
signing-block layout of the fixtures was cross-checked with Androguard 4.1.4.

**Before the first public release, also run the tool once on the real release APK, next to `apksigner verify
--print-certs`, and confirm both report the same certificate.**
