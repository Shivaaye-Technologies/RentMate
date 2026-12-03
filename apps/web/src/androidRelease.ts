/**
 * The website's "RentMate for Android" section. A download link comes ONLY from a release manifest written by
 * scripts/android-release/verify.mjs after it verified the exact APK (SHA-256 equal to the release approved in the
 * reviewed trust file, full v2/v3 signature, trusted signer certificate, package id, version and versionCode),
 * checked the approval against EAS's own build record and artifact (build ID, source commit, hash, certificate) and
 * confirmed the official GitHub release asset is publicly serving that file. Google Play links are disabled: what Play
 * distributes cannot be compared with the verified file.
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
  "eas_build_record",
  "source_commit",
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
    easBuildId?: string;
    gitCommit?: string;
    easArtifactSha256?: string;
    checks?: Record<string, boolean>;
  };
};
export type TrustFile = {
  package: string;
  trustedCertSha256: string[];
  neverTrust?: Record<string, string>;
  github?: { owner: string; repo: string };
  eas?: { accountName?: string; projectId?: string; projectSlug?: string; allowedProfiles?: string[] };
  approvedReleases?: {
    package: string;
    versionName: string;
    versionCode: number;
    channel: string;
    easBuildId: string;
    gitCommit: string;
    apkSha256: string;
    signingCertSha256: string;
    approvedBy: string;
    approvedAt: string;
  }[];
};

export type AndroidDownload =
  { kind: "apk"; url: string; sha256: string; versionName: string; versionCode: number } | { kind: "soon" };

const HEX64 = /^[0-9a-f]{64}$/;
const HEX40 = /^[0-9a-f]{40}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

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
  const approved = (trust.approvedReleases ?? []).filter(
    (a) => a?.versionName === r.versionName && a?.versionCode === r.versionCode,
  );
  const verified =
    r.channel === "apk" &&
    r.package === ANDROID_PACKAGE &&
    trust.package === ANDROID_PACKAGE &&
    /^\d+\.\d+\.\d+$/.test(r.versionName) &&
    Number.isInteger(r.versionCode) &&
    r.versionCode > 0 &&
    HEX64.test(r.apkSha256) &&
    HEX64.test(r.signingCertSha256) &&
    trusted.includes(r.signingCertSha256) &&
    !never.includes(r.signingCertSha256) &&
    (trust.eas?.allowedProfiles?.length ?? 0) > 0 &&
    approved.length === 1 &&
    approved[0].package === ANDROID_PACKAGE &&
    approved[0].channel === "apk" &&
    UUID.test(approved[0].easBuildId ?? "") &&
    HEX40.test(approved[0].gitCommit ?? "") &&
    approved[0].apkSha256 === r.apkSha256 &&
    approved[0].signingCertSha256 === r.signingCertSha256 &&
    approved[0].easBuildId === r.easBuildId &&
    approved[0].gitCommit === r.gitCommit &&
    r.easArtifactSha256 === r.apkSha256 &&
    REQUIRED_CHECKS.every((k) => r.checks?.[k] === true);
  if (!verified) return { kind: "soon" };
  // Google Play links are disabled (see scripts/android-release/verify.mjs PLAY_DISABLED).
  if (isOfficialApkUrl(r.url, trust, r.versionName)) {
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
