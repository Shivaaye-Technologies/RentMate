#!/usr/bin/env node
// Release-time verification of the exact Android APK that will be offered on the website.
//
//   node scripts/android-release/verify.mjs --apk app-release.apk --version-name 1.0.0 --version-code 5 \
//        --channel apk --expect-sha256 <sha256 from the trusted build record> \
//        --url https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk \
//        [--out apps/web/src/androidRelease.manifest.json]
//
// Checks, all required (fails closed): release metadata present; the trust file names an approved signer certificate
// AND an approved release (version, versionCode, SHA-256, who approved it, where the hash came from); the APK's actual
// SHA-256 equals both that approved hash and the operator's --expect-sha256 (a computed hash alone proves nothing); a
// full v2/v3 signature verification; the signer certificate is trusted (and not a known internal or public debug key);
// package id, versionName and versionCode; the URL is an official GitHub release asset; and that asset is publicly
// downloadable now and byte-identical. Google Play links are disabled: the file Play distributes is re-signed and split
// per device by Google and cannot be fetched and compared without a Play developer account, so a listing cannot be
// proven to serve the verified release. Only when everything passes is a release manifest written. The website shows a download link only from such a manifest,
// re-checked at build time (check-web-manifest.mjs). No keys or passwords are read or needed: an APK holds only public
// certificates.
import { createHash } from "node:crypto";
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { ApkError, inspectApk } from "./apk.mjs";

export const PACKAGE = "com.shivaayetechnologies.rentmate";
export const PLAY_URL = `https://play.google.com/store/apps/details?id=${PACKAGE}`;
export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..", "..");
export const TRUST_PATH = join(ROOT, "release", "android-release-trust.json");
export const WEB_MANIFEST_PATH = join(ROOT, "apps", "web", "src", "androidRelease.manifest.json");
const MAX_DOWNLOAD = 300 * 1024 * 1024;

const sha256 = (buf) => createHash("sha256").update(buf).digest("hex");
const normHex = (s) =>
  String(s ?? "")
    .replace(/[^0-9a-f]/gi, "")
    .toLowerCase();
const SEMVER = /^\d+\.\d+\.\d+$/;
const HEX64 = /^[0-9a-f]{64}$/;

/** Why the Play channel is off. Kept as one message so the tool, the build gate and the docs say the same thing. */
export const PLAY_DISABLED =
  "Google Play links are disabled: Play re-signs and splits the app per device, and the file it distributes cannot be " +
  "fetched and compared without a Play developer account, so a listing cannot be proven to serve the verified release";

/**
 * The approved release for this version from the reviewed trust file, or why there is none. The hash must have been
 * recorded from a trusted build record (for example the CI or EAS build output), never from the release asset itself.
 */
export function approvedReleaseProblem(trust, versionName, versionCode, url) {
  const list = Array.isArray(trust?.approvedReleases) ? trust.approvedReleases : [];
  const matches = list.filter((a) => a?.versionName === versionName && a?.versionCode === versionCode);
  if (matches.length === 0)
    return { problem: `no approved release ${versionName} (${versionCode}) in the trust file` };
  if (matches.length > 1)
    return { problem: `more than one approved entry for ${versionName} (${versionCode})` };
  const a = matches[0];
  if (a.channel !== "apk") return { problem: "the approved release must be channel apk" };
  if (!HEX64.test(String(a.apkSha256 ?? "")))
    return { problem: "the approved SHA-256 is missing or malformed" };
  if (typeof a.approvedBy !== "string" || !a.approvedBy.trim())
    return { problem: "the approval names no approver" };
  if (typeof a.hashSource !== "string" || !a.hashSource.trim())
    return { problem: "the approval does not say where the hash came from" };
  if (url && (a.hashSource.includes(url) || /github\.com\/[^ ]*\/releases\/download\//i.test(a.hashSource)))
    return {
      problem: "the approved hash was taken from the release asset itself, which cannot vouch for itself",
    };
  return { approved: a };
}

export function loadTrust(path = TRUST_PATH) {
  const raw = readFileSync(path);
  return { trust: JSON.parse(raw.toString("utf8")), trustSha256: sha256(raw) };
}

/** Official locations only: the Play listing of the package, or a release asset of the configured GitHub repo. */
export function officialUrlProblem(channel, url, trust, versionName) {
  let u;
  try {
    u = new URL(url);
  } catch {
    return "not a URL";
  }
  if (u.protocol !== "https:" || u.username || u.password || u.port || u.hash)
    return "must be a plain https URL";
  if (channel === "play") return PLAY_DISABLED;
  if (channel !== "apk") return "unknown channel";
  if (u.hostname !== "github.com" || u.search) return "APKs are published only as GitHub release assets";
  const m = /^\/([^/]+)\/([^/]+)\/releases\/download\/([^/]+)\/([A-Za-z0-9._-]+\.apk)$/.exec(u.pathname);
  if (!m) return "not a GitHub release asset";
  if (m[1] !== trust.github?.owner || m[2] !== trust.github?.repo) return "not the official repository";
  if (m[3] !== `v${versionName}`) return `release tag must be v${versionName}`;
  if (/(internal|preview|staging|debug|test|dev|beta|alpha|qa|canary)/i.test(m[4]))
    return "looks like an internal build";
  return null;
}

async function downloadLimited(fetchFn, url) {
  const res = await fetchFn(url, { redirect: "follow" });
  if (!res.ok) return { status: res.status, body: null };
  const len = Number(res.headers?.get?.("content-length") ?? 0);
  if (len > MAX_DOWNLOAD) return { status: res.status, body: null, tooLarge: true };
  const body = Buffer.from(await res.arrayBuffer());
  return { status: res.status, body: body.length > MAX_DOWNLOAD ? null : body };
}

/** Is the URL publicly serving this exact release right now? */
export async function publicAvailabilityProblem(channel, url, apkSha256, fetchFn) {
  if (typeof fetchFn !== "function") return "no network access to check public availability";
  try {
    if (channel !== "apk") return PLAY_DISABLED;
    const r = await downloadLimited(fetchFn, url);
    if (!r.body)
      return `release asset is not publicly downloadable (HTTP ${r.status}${r.tooLarge ? ", too large" : ""})`;
    if (sha256(r.body) !== apkSha256) return "the published file is not byte-identical to the verified APK";
    return null;
  } catch (e) {
    return `could not reach ${new URL(url).hostname}: ${e?.message ?? e}`;
  }
}

/**
 * Runs every check. Returns { ok, checks: [{ id, ok, detail }], manifest | null }. The manifest is produced only when
 * every check passed.
 */
export async function verifyRelease({ apk, trust, trustSha256, expected, fetchFn, now = new Date() }) {
  const checks = [];
  const add = (id, ok, detail = "") => checks.push({ id, ok: Boolean(ok), detail });
  const e = expected ?? {};

  const metaProblems = [];
  if (!SEMVER.test(String(e.versionName ?? ""))) metaProblems.push("versionName (x.y.z)");
  if (!Number.isInteger(e.versionCode) || e.versionCode < 1)
    metaProblems.push("versionCode (positive integer)");
  if (e.channel !== "apk" && e.channel !== "play") metaProblems.push("channel (apk or play)");
  if (!e.url) metaProblems.push("url");
  add(
    "release_metadata",
    metaProblems.length === 0,
    metaProblems.length ? `missing or invalid: ${metaProblems.join(", ")}` : "",
  );
  add("channel_supported", e.channel === "apk", e.channel === "play" ? PLAY_DISABLED : "");

  const trusted = (trust?.trustedCertSha256 ?? []).map(normHex).filter((h) => h.length === 64);
  const never = Object.keys(trust?.neverTrust ?? {}).map(normHex);
  add(
    "trust_configured",
    trust?.package === PACKAGE && trusted.length > 0 && trusted.every((h) => !never.includes(h)),
    trusted.length ? "" : "no approved release signing certificate in release/android-release-trust.json",
  );

  if (!Buffer.isBuffer(apk) || apk.length === 0) {
    add("apk_present", false, "no APK file");
    return { ok: false, checks, manifest: null };
  }
  add("apk_present", true);
  const apkSha256 = sha256(apk);
  const approval = approvedReleaseProblem(trust, e.versionName, e.versionCode, e.url);
  add(
    "approved_release",
    !approval.problem,
    approval.problem ?? `approved by ${approval.approved.approvedBy}`,
  );
  const operator = String(e.apkSha256 ?? "").toLowerCase();
  const approvedHash = approval.approved?.apkSha256 ?? null;
  const hashProblem = !operator
    ? "no expected SHA-256 was given (--expect-sha256 from the trusted build record)"
    : !HEX64.test(operator)
      ? "the expected SHA-256 is malformed (64 lowercase hex characters)"
      : !approvedHash
        ? "no approved SHA-256 to compare with"
        : operator !== approvedHash
          ? "the expected SHA-256 differs from the approved release in the trust file"
          : apkSha256 !== approvedHash
            ? `the file's SHA-256 ${apkSha256} is not the approved release`
            : null;
  add("apk_sha256", !hashProblem, hashProblem ?? apkSha256);

  let info = null;
  try {
    info = inspectApk(apk);
    add("signature_valid", true, `${info.signature.scheme}, signer ${info.signature.certSha256}`);
  } catch (err) {
    add(
      "signature_valid",
      false,
      err instanceof ApkError ? `${err.code}: ${err.message}` : `unreadable APK: ${err?.message ?? err}`,
    );
    return { ok: false, checks, manifest: null };
  }

  const cert = info.signature.certSha256;
  add(
    "signer_trusted",
    trusted.includes(cert) && !never.includes(cert),
    never.includes(cert)
      ? `signer ${cert} is explicitly never trusted for public release`
      : trusted.includes(cert)
        ? ""
        : `signer ${cert} is not an approved release certificate`,
  );
  add("package_id", info.manifest.package === PACKAGE, `found ${info.manifest.package}`);
  add(
    "version_name",
    info.manifest.versionName === e.versionName,
    `APK ${info.manifest.versionName}, expected ${e.versionName}`,
  );
  add(
    "version_code",
    info.manifest.versionCode === e.versionCode,
    `APK ${info.manifest.versionCode}, expected ${e.versionCode}`,
  );

  const urlProblem = e.url ? officialUrlProblem(e.channel, e.url, trust ?? {}, e.versionName) : "no URL";
  add("official_url", !urlProblem, urlProblem ?? "");
  const availability = urlProblem
    ? "skipped: URL is not official"
    : await publicAvailabilityProblem(e.channel, e.url, apkSha256, fetchFn);
  add("publicly_available", !availability, availability ?? "");

  const ok = checks.every((c) => c.ok);
  const manifest = ok
    ? {
        schema: 1,
        release: {
          channel: e.channel,
          url: e.url,
          package: info.manifest.package,
          versionName: info.manifest.versionName,
          versionCode: info.manifest.versionCode,
          apkSha256,
          apkSize: apk.length,
          signingCertSha256: cert,
          signatureScheme: info.signature.scheme,
          approvedBy: approval.approved?.approvedBy ?? null,
          trustFileSha256: trustSha256 ?? null,
          verifiedAt: now.toISOString(),
          tool: "scripts/android-release/verify.mjs",
          checks: Object.fromEntries(checks.map((c) => [c.id, c.ok])),
        },
      }
    : null;
  return { ok, checks, manifest };
}

function parseArgs(argv) {
  const out = {};
  for (let i = 0; i < argv.length; i += 2) {
    const k = argv[i];
    if (!k?.startsWith("--")) throw new Error(`unexpected argument ${k}`);
    out[k.slice(2)] = argv[i + 1];
  }
  return out;
}

async function main(argv) {
  let args;
  try {
    args = parseArgs(argv);
  } catch (e) {
    console.error(String(e.message));
    return 2;
  }
  const { trust, trustSha256 } = loadTrust(args.trust ?? TRUST_PATH);
  const apk = args.apk && existsSync(args.apk) ? readFileSync(args.apk) : null;
  const channel = args.channel;
  const expected = {
    versionName: args["version-name"],
    versionCode:
      args["version-code"] && /^\d+$/.test(args["version-code"]) ? Number(args["version-code"]) : undefined,
    channel,
    url: args.url,
    apkSha256: args["expect-sha256"],
  };
  const r = await verifyRelease({ apk, trust, trustSha256, expected, fetchFn: globalThis.fetch });
  for (const c of r.checks)
    console.log(`${c.ok ? "ok  " : "FAIL"} ${c.id}${c.detail ? `: ${c.detail}` : ""}`);
  if (!r.ok) {
    console.log("NOT VERIFIED. No manifest written; the website keeps showing 'coming soon'.");
    return 1;
  }
  const out = args.out ?? null;
  const text = `${JSON.stringify(r.manifest, null, 2)}\n`;
  if (out) writeFileSync(out, text);
  else process.stdout.write(text);
  console.log(`VERIFIED${out ? `: manifest written to ${out}` : ""}.`);
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main(process.argv.slice(2)).then((c) => process.exit(c));
