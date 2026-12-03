/**
 * The website's "RentMate for Android" section. A download link comes ONLY from a release manifest written by
 * scripts/android-release/verify.mjs after it verified the exact APK (SHA-256, full v2/v3 signature, trusted signer
 * certificate, package id, version and versionCode) and confirmed the official URL is publicly serving that file.
 * The website build re-runs that check (scripts/android-release/check-web-manifest.mjs) and fails on any mismatch.
 *
 * There is no configuration flag that can turn a link on. With no verified release (today), the section says
 * "Android app coming soon". Internal testing APKs stay private.
 */
import releaseManifest from "./androidRelease.manifest.json";
import trustFile from "../../../release/android-release-trust.json";

/** Must equal apps/mobile/app.config.ts ANDROID_PACKAGE (a test pins this). */
export const ANDROID_PACKAGE = "com.shivaayetechnologies.rentmate";
export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

const REQUIRED_CHECKS = [
  "release_metadata",
  "trust_configured",
  "apk_present",
  "apk_sha256",
  "signature_valid",
  "signer_trusted",
  "package_id",
  "version_name",
  "version_code",
  "official_url",
  "publicly_available",
] as const;

export type ReleaseManifest = {
  schema: number;
  release: null | {
    channel: string;
    url: string;
    package: string;
    versionName: string;
    versionCode: number;
    apkSha256: string;
    signingCertSha256: string;
    checks?: Record<string, boolean>;
  };
};
export type TrustFile = {
  package: string;
  trustedCertSha256: string[];
  neverTrust?: Record<string, string>;
  github?: { owner: string; repo: string };
};

export type AndroidDownload =
  | { kind: "play"; url: string; versionName: string }
  | { kind: "apk"; url: string; sha256: string; versionName: string; versionCode: number }
  | { kind: "soon" };

const HEX64 = /^[0-9a-f]{64}$/;

/** The official Play listing of RentMate's package (no other host, path, id or credentials). */
export function isOfficialPlayUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    u.hostname === "play.google.com" &&
    !u.port &&
    !u.username &&
    !u.password &&
    u.pathname === "/store/apps/details" &&
    u.searchParams.getAll("id").length === 1 &&
    u.searchParams.get("id") === ANDROID_PACKAGE
  );
}

/** A release asset of the official GitHub repository, tagged v<versionName>, not an internal build. */
export function isOfficialApkUrl(raw: string | undefined, trust: TrustFile, versionName: string): boolean {
  if (!raw) return false;
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.hostname !== "github.com" || u.port || u.username || u.search || u.hash)
    return false;
  const m = /^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([A-Za-z0-9._-]+\.apk)$/.exec(u.pathname);
  if (!m || !trust.github) return false;
  return (
    m[1] === trust.github.owner &&
    m[2] === trust.github.repo &&
    m[3] === `v${versionName}` &&
    !/(internal|preview|staging|debug|test|dev|beta|alpha|qa|canary)/i.test(m[4])
  );
}

/** What the section shows. Anything short of a fully verified manifest from a trusted signer is "coming soon". */
export function androidDownload(
  manifest: ReleaseManifest = releaseManifest as ReleaseManifest,
  trust: TrustFile = trustFile as TrustFile,
): AndroidDownload {
  const r = manifest?.schema === 1 ? manifest.release : null;
  if (!r) return { kind: "soon" };
  const trusted = (trust.trustedCertSha256 ?? []).map((h) => h.toLowerCase().replace(/[^0-9a-f]/g, ""));
  const never = Object.keys(trust.neverTrust ?? {});
  const verified =
    r.package === ANDROID_PACKAGE &&
    trust.package === ANDROID_PACKAGE &&
    /^\d+\.\d+\.\d+$/.test(r.versionName) &&
    Number.isInteger(r.versionCode) &&
    r.versionCode > 0 &&
    HEX64.test(r.apkSha256) &&
    HEX64.test(r.signingCertSha256) &&
    trusted.includes(r.signingCertSha256) &&
    !never.includes(r.signingCertSha256) &&
    REQUIRED_CHECKS.every((k) => r.checks?.[k] === true);
  if (!verified) return { kind: "soon" };
  if (r.channel === "play" && isOfficialPlayUrl(r.url))
    return { kind: "play", url: r.url, versionName: r.versionName };
  if (r.channel === "apk" && isOfficialApkUrl(r.url, trust, r.versionName)) {
    return {
      kind: "apk",
      url: r.url,
      sha256: r.apkSha256,
      versionName: r.versionName,
      versionCode: r.versionCode,
    };
  }
  return { kind: "soon" };
}
