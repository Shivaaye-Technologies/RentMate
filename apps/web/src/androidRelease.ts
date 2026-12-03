/**
 * The website's "Download the Android app" section. A link is shown only for an official, verified release:
 *
 *  - the Google Play listing of the permanent package id (com.shivaayetechnologies.rentmate), or
 *  - a signed release APK whose release was explicitly marked verified at build time, served from this website
 *    (/downloads/…apk) or from the official GitHub release of Shivaaye-Technologies/RentMate, with its SHA-256 and
 *    version published next to it.
 *
 * Anything else (no configuration, an internal/preview build, a file-sharing host, a typo) shows "coming soon", so a
 * broken or unofficial download link can never be published by accident. Internal testing APKs stay private.
 */

/** Must equal apps/mobile/app.config.ts ANDROID_PACKAGE (a test pins this). */
export const ANDROID_PACKAGE = "com.shivaayetechnologies.rentmate";
export const PLAY_STORE_URL = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;

export type AndroidReleaseEnv = {
  VITE_ANDROID_PLAY_URL?: string;
  VITE_ANDROID_APK_URL?: string;
  VITE_ANDROID_APK_SHA256?: string;
  VITE_ANDROID_APK_VERSION?: string;
  /** "true" only after the exact APK was checked: release-signed with the production key, hash matches. */
  VITE_ANDROID_APK_VERIFIED?: string;
};

export type AndroidDownload =
  | { kind: "play"; url: string }
  | { kind: "apk"; url: string; sha256: string; version: string }
  | { kind: "soon" };

/** True only for the official Play listing of RentMate's package (extra query such as hl=en is allowed). */
export function isOfficialPlayUrl(raw: string | undefined): boolean {
  if (!raw) return false;
  let u: URL;
  try {
    u = new URL(raw.trim());
  } catch {
    return false;
  }
  return (
    u.protocol === "https:" &&
    u.hostname === "play.google.com" &&
    u.port === "" &&
    u.username === "" &&
    u.pathname === "/store/apps/details" &&
    u.searchParams.getAll("id").length === 1 &&
    u.searchParams.get("id") === ANDROID_PACKAGE
  );
}

const INTERNAL_HINT = /(internal|preview|staging|debug|test|dev|beta|alpha|qa|canary)/i;
const SEMVER = /^\d+\.\d+\.\d+$/;
const SHA256 = /^[a-f0-9]{64}$/;
const GITHUB_RELEASE =
  /^\/Shivaaye-Technologies\/RentMate\/releases\/download\/v\d+\.\d+\.\d+\/[A-Za-z0-9._-]+\.apk$/;
const SITE_DOWNLOAD = /^\/downloads\/[A-Za-z0-9._-]+\.apk$/;

/** A release APK location we accept: this site's /downloads/ path, or the official GitHub release asset. */
export function isOfficialApkUrl(raw: string | undefined, siteOrigin?: string): boolean {
  if (!raw) return false;
  const value = raw.trim();
  if (SITE_DOWNLOAD.test(value)) return !INTERNAL_HINT.test(value);
  let u: URL;
  try {
    u = new URL(value);
  } catch {
    return false;
  }
  if (u.protocol !== "https:" || u.username || u.password || u.search || u.hash || u.port) return false;
  const path = decodeURIComponent(u.pathname);
  if (INTERNAL_HINT.test(path)) return false;
  if (u.hostname === "github.com") return GITHUB_RELEASE.test(path);
  if (siteOrigin && u.origin === siteOrigin) return SITE_DOWNLOAD.test(path);
  return false;
}

/** Decide what the download section shows. Play wins over a direct APK when both are configured. */
export function androidDownload(env: AndroidReleaseEnv, siteOrigin?: string): AndroidDownload {
  if (isOfficialPlayUrl(env.VITE_ANDROID_PLAY_URL))
    return { kind: "play", url: env.VITE_ANDROID_PLAY_URL!.trim() };
  const url = env.VITE_ANDROID_APK_URL?.trim();
  const sha256 = env.VITE_ANDROID_APK_SHA256?.trim().toLowerCase() ?? "";
  const version = env.VITE_ANDROID_APK_VERSION?.trim() ?? "";
  if (
    env.VITE_ANDROID_APK_VERIFIED === "true" &&
    isOfficialApkUrl(url, siteOrigin) &&
    SHA256.test(sha256) &&
    SEMVER.test(version)
  ) {
    return { kind: "apk", url: url!, sha256, version };
  }
  return { kind: "soon" };
}
