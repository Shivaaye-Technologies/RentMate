import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import {
  ANDROID_PACKAGE,
  PLAY_STORE_URL,
  androidDownload,
  isOfficialApkUrl,
  isOfficialPlayUrl,
  type ReleaseManifest,
  type TrustFile,
} from "./androidRelease";
import { AndroidDownload } from "./components/AndroidDownload";

const CERT = "c".repeat(64);
const SHA = "a".repeat(64);
const GH = "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk";
const ALL_CHECKS = Object.fromEntries(
  [
    "release_metadata",
    "channel_supported",
    "trust_configured",
    "approved_release",
    "apk_present",
    "apk_sha256",
    "signature_valid",
    "signer_trusted",
    "package_id",
    "version_name",
    "version_code",
    "official_url",
    "publicly_available",
  ].map((k) => [k, true]),
);
const approval = (over: Partial<NonNullable<TrustFile["approvedReleases"]>[number]> = {}) => ({
  versionName: "1.0.0",
  versionCode: 5,
  channel: "apk",
  apkSha256: SHA,
  approvedBy: "Release Approver",
  hashSource: "CI build record 123",
  ...over,
});
const trust = (certs: string[] = [CERT], approvedReleases = [approval()]): TrustFile => ({
  package: ANDROID_PACKAGE,
  trustedCertSha256: certs,
  approvedReleases,
  neverTrust: { ["e".repeat(64)]: "internal" },
  github: { owner: "Shivaaye-Technologies", repo: "RentMate" },
});
const manifest = (over: Partial<NonNullable<ReleaseManifest["release"]>> = {}): ReleaseManifest => ({
  schema: 1,
  release: {
    channel: "apk",
    url: GH,
    package: ANDROID_PACKAGE,
    versionName: "1.0.0",
    versionCode: 5,
    apkSha256: SHA,
    signingCertSha256: CERT,
    checks: { ...ALL_CHECKS },
    ...over,
  },
});

describe("Android download section", () => {
  it("uses the same permanent package id as the Android app", () => {
    const cfg = readFileSync(join(__dirname, "..", "..", "mobile", "app.config.ts"), "utf8");
    expect(cfg).toContain(`export const ANDROID_PACKAGE = "${ANDROID_PACKAGE}";`);
  });

  it("shows 'coming soon' with the committed manifest and trust file (no verified release yet)", () => {
    expect(androidDownload()).toEqual({ kind: "soon" });
    const html = renderToStaticMarkup(createElement(AndroidDownload, {}));
    expect(html).toContain("Android app coming soon");
    expect(html).not.toMatch(/href=/);
  });

  it("has no configuration flag that can turn a link on", () => {
    const src = readFileSync(join(__dirname, "androidRelease.ts"), "utf8");
    expect(src).not.toMatch(/import\.meta\.env|VITE_ANDROID/);
    expect(readFileSync(join(__dirname, "vite-env.d.ts"), "utf8")).not.toMatch(/VITE_ANDROID/);
  });

  it("links a release only when the manifest is fully verified by a trusted signer", () => {
    expect(androidDownload(manifest(), trust())).toMatchObject({
      kind: "apk",
      url: GH,
      versionName: "1.0.0",
    });
  });

  it("never links Google Play, even for RentMate's own listing in a fully verified manifest", () => {
    expect(androidDownload(manifest({ channel: "play", url: PLAY_STORE_URL }), trust())).toEqual({
      kind: "soon",
    });
    const html = renderToStaticMarkup(
      createElement(AndroidDownload, {
        download: androidDownload(manifest({ channel: "play", url: PLAY_STORE_URL }), trust()),
      }),
    );
    expect(html).not.toMatch(/play\.google|Google Play/);
  });

  it("requires the exact release to be approved in the trust file", () => {
    const soon = (t: TrustFile, m = manifest()) => expect(androidDownload(m, t)).toEqual({ kind: "soon" });
    soon(trust([CERT], [])); // no approval (today)
    soon(trust([CERT], [approval({ apkSha256: "b".repeat(64) })])); // approved hash is another file
    soon(trust([CERT], [approval({ versionCode: 6 })])); // another version approved
    soon(trust([CERT], [approval({ channel: "play" })]));
    soon(trust([CERT], [approval(), approval()])); // ambiguous
  });

  it("stays 'coming soon' for anything short of that", () => {
    const soon = (m: ReleaseManifest, t: TrustFile = trust()) =>
      expect(androidDownload(m, t)).toEqual({ kind: "soon" });
    soon(manifest(), trust([])); // nothing trusted (today)
    soon(manifest({ signingCertSha256: "d".repeat(64) })); // untrusted signer
    soon(manifest({ signingCertSha256: "e".repeat(64) }), trust(["e".repeat(64)])); // never-trust key
    soon(manifest({ package: "com.other.app" }));
    soon(manifest({ apkSha256: "abc" }));
    soon(manifest({ versionName: "latest" }));
    soon(manifest({ versionCode: 0 }));
    soon(manifest({ checks: { ...ALL_CHECKS, publicly_available: false } }));
    soon(manifest({ checks: { verified: true } }));
    soon(manifest({ url: "https://expo.dev/artifacts/eas/abc.apk" }));
    soon(manifest({ url: GH.replace("v1.0.0", "v0.9.0") }));
    soon(manifest({ channel: "play", url: "https://play.google.com/store/apps/details?id=com.other.app" }));
    soon({ schema: 2, release: manifest().release });
  });

  it("accepts only official Play and GitHub release URLs", () => {
    expect(isOfficialPlayUrl(PLAY_STORE_URL)).toBe(true);
    for (const bad of [
      "http://play.google.com/store/apps/details?id=com.shivaayetechnologies.rentmate",
      "https://play.google.com.evil.example/store/apps/details?id=com.shivaayetechnologies.rentmate",
      "https://play.google.com/store/apps/details?id=com.shivaayetechnologies.rentmate&id=x",
      "https://user@play.google.com/store/apps/details?id=com.shivaayetechnologies.rentmate",
    ])
      expect(isOfficialPlayUrl(bad), bad).toBe(false);
    expect(isOfficialApkUrl(GH, trust(), "1.0.0")).toBe(true);
    for (const bad of [
      "https://github.com/someone/RentMate/releases/download/v1.0.0/rentmate.apk",
      "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-staging.apk",
      `${GH}?x=1`,
      `${GH}#x`,
      "/downloads/rentmate-1.0.0.apk",
      "https://rentmate.example/downloads/rentmate-1.0.0.apk",
    ])
      expect(isOfficialApkUrl(bad, trust(), "1.0.0"), bad).toBe(false);
  });

  it("shows install guidance and the hash next to a verified APK", () => {
    const html = renderToStaticMarkup(
      createElement(AndroidDownload, { download: androidDownload(manifest(), trust()) }),
    );
    expect(html).toContain(`href="${GH}"`);
    expect(html).toContain("v1.0.0");
    expect(html).toContain(SHA);
    expect(html).toMatch(/unknown sources/);
  });
});
