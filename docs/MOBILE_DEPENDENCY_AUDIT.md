# Mobile dependency audit (apps/mobile, `npm audit --omit=dev`)

Checked 2026-12-03 on Expo SDK 58 (`expo@58.0.26`, React Native 0.88). Every finding is in Expo's **build and
command-line tooling** (`@expo/cli`, `@expo/fingerprint`), which runs on developer and build machines. None of it is
bundled into the Android app.

## Fixed (compatible patch versions, no forced upgrade)

Updated only these two packages: 12 lines of `package-lock.json`, no `package.json` change, no Expo upgrade.

| Package     | Was   | Now   | Severity | Advisory                                                                                                                         | Path                                                                                                                                          |
| ----------- | ----- | ----- | -------- | -------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------- |
| cross-spawn | 7.0.6 | 7.1.2 | critical | [GHSA-ghv9-86vm-4v8m](https://github.com/advisories/GHSA-ghv9-86vm-4v8m): command injection on Windows when spawning batch files | `expo > @expo/cli > @expo/spawn-async > cross-spawn`; `@expo/cli > @react-native/dev-middleware > @react-native/debugger-shell > cross-spawn` |
| node-forge  | 1.4.3 | 1.4.4 | low      | [GHSA-w73w-hhm4-q25p](https://github.com/advisories/GHSA-w73w-hhm4-q25p): multi-prime RSA keys read as two-prime                 | `expo > @expo/cli > node-forge`; `@expo/cli > @expo/code-signing-certificates > node-forge`                                                   |

Both are within the version ranges Expo already declares (`^7.0.x`, `^1.x`).

## Not safely upgradable now (4 moderate entries, one root cause)

| Package   | Version | Advisories                                                                                                                                                                                                 | Why it stays                                                                                                                                                        |
| --------- | ------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| minimatch | 10.2.6  | [GHSA-g3hv-75wg-m249](https://github.com/advisories/GHSA-g3hv-75wg-m249) (glob-pattern denial of service), [GHSA-c859-jr93-m5j4](https://github.com/advisories/GHSA-c859-jr93-m5j4) (`minimatch.escape()`) | The fix is minimatch 11.0.8+, a major version. No patched 10.x exists. `@expo/fingerprint` requires `^10.2.6` in every release, including 0.22.0 used by Expo 58.1. |

The other three entries (`@expo/fingerprint`, `expo`, `@config-plugins/react-native-webrtc`) are reported only because
they depend on that minimatch. `npm audit fix --force` would **downgrade Expo to SDK 52**, which is not acceptable.
Forcing minimatch 11 into Expo's tooling with an `overrides` entry would be an untested major change inside the build
toolchain.

**Exposure:** `@expo/fingerprint` matches glob patterns from this repository's own configuration when computing build
fingerprints. It never sees user input, and it does not ship in the app. The risk is low.

**Next step:** upgrade when Expo releases an `@expo/fingerprint` on minimatch 11 (watch Expo SDK 58 patch releases),
then rerun the checks below.

## Checks after the update

Mobile typecheck, ESLint, Vitest (150 tests), native config (17 checks), Android export (1,537 modules) and the
bundle-secret scan (19 checks) all passed.
