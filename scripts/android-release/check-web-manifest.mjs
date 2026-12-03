#!/usr/bin/env node
// Runs before every website build. The download link comes only from apps/web/src/androidRelease.manifest.json, and
// this re-checks that manifest against the current trust file and the live release, so a hand-edited manifest or a
// changed trust file cannot publish a link:
//
//   release null                      -> ok, the site shows "Android app coming soon"
//   release present, any check fails -> the build fails (nothing is published)
//
// The release must be a GitHub release asset whose version is approved in the current trust file with the same SHA-256,
// EAS build ID, source commit and signing certificate; EAS's own build record and artifact are fetched again and must
// still match the approval (EXPO_TOKEN from the environment; without it a manifest with a release fails the build); and
// the published file is downloaded again and fully re-verified (hash, v2/v3 signature, trusted signer, package,
// version). Google Play links are refused (PLAY_DISABLED): what Play distributes cannot be compared with the verified
// file.
import { readFileSync } from "node:fs";
import { inspectApk } from "./apk.mjs";
import { easBuildEvidence, easClient } from "./eas.mjs";
import {
  approvedReleaseProblem,
  loadTrust,
  officialUrlProblem,
  PACKAGE,
  PLAY_DISABLED,
  WEB_MANIFEST_PATH,
} from "./verify.mjs";

const HEX64 = /^[0-9a-f]{64}$/;

/** Static checks that need no network (also mirrored in the website's own gate). */
export function manifestProblems(manifest, trust, trustSha256) {
  if (!manifest || manifest.schema !== 1) return ["manifest schema must be 1"];
  const r = manifest.release;
  if (r === null) return [];
  const p = [];
  if (typeof r !== "object") return ["release must be an object or null"];
  if (r.channel !== "apk") p.push(r.channel === "play" ? PLAY_DISABLED : "channel must be apk");
  if (r.package !== PACKAGE) p.push("package id");
  if (!/^\d+\.\d+\.\d+$/.test(r.versionName ?? "")) p.push("versionName");
  if (!Number.isInteger(r.versionCode) || r.versionCode < 1) p.push("versionCode");
  if (!HEX64.test(r.apkSha256 ?? "")) p.push("apkSha256");
  if (!HEX64.test(r.signingCertSha256 ?? "")) p.push("signingCertSha256");
  const trusted = (trust.trustedCertSha256 ?? []).map((h) => h.toLowerCase().replace(/[^0-9a-f]/g, ""));
  const never = Object.keys(trust.neverTrust ?? {});
  if (!trusted.includes(r.signingCertSha256) || never.includes(r.signingCertSha256))
    p.push("signer is not trusted");
  const approval = approvedReleaseProblem(trust, r.versionName, r.versionCode);
  if (approval.problem) p.push(`approval: ${approval.problem}`);
  else {
    const a = approval.approved;
    if (a.apkSha256 !== r.apkSha256) p.push("apkSha256 is not the approved release hash");
    if (a.signingCertSha256 !== r.signingCertSha256)
      p.push("signingCertSha256 is not the approved certificate");
    if (a.easBuildId !== r.easBuildId) p.push("easBuildId is not the approved EAS build");
    if (a.gitCommit !== r.gitCommit) p.push("gitCommit is not the approved source commit");
    if (r.easArtifactSha256 !== a.apkSha256)
      p.push("the recorded EAS artifact hash is not the approved hash");
  }
  if (!Array.isArray(trust.eas?.allowedProfiles) || trust.eas.allowedProfiles.length === 0)
    p.push("no EAS build profile is approved for public release");
  if (r.trustFileSha256 !== trustSha256)
    p.push("trust file changed since verification; verify the release again");
  const urlProblem = officialUrlProblem(r.channel, r.url ?? "", trust, r.versionName);
  if (urlProblem) p.push(`url: ${urlProblem}`);
  const required = [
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
  ];
  if (!required.every((k) => r.checks?.[k] === true)) p.push("not every verification check passed");
  return p;
}

export async function checkWebManifest({ manifest, trust, trustSha256, fetchFn, eas }) {
  const problems = manifestProblems(manifest, trust, trustSha256);
  if (problems.length || manifest.release === null) return problems;
  const r = manifest.release;
  const approval = approvedReleaseProblem(trust, r.versionName, r.versionCode).approved;
  const evidence = await easBuildEvidence({
    approval,
    trust,
    versionName: r.versionName,
    versionCode: r.versionCode,
    client: eas,
  });
  if (evidence.problems.length) return evidence.problems.map((x) => `EAS: ${x}`);
  try {
    const res = await fetchFn(r.url, { redirect: "follow" });
    if (!res.ok) return [`release asset is not publicly downloadable (HTTP ${res.status})`];
    const apk = Buffer.from(await res.arrayBuffer());
    const info = inspectApk(apk);
    const out = [];
    if (info.sha256 !== r.apkSha256) out.push("published file differs from the verified APK");
    if (info.signature.certSha256 !== r.signingCertSha256) out.push("published file has a different signer");
    if (info.manifest.package !== PACKAGE) out.push("published file has a different package id");
    if (info.manifest.versionName !== r.versionName || info.manifest.versionCode !== r.versionCode)
      out.push("published file has a different version");
    return out;
  } catch (e) {
    return [`could not re-verify the published APK: ${e?.message ?? e}`];
  }
}

async function main() {
  const manifest = JSON.parse(readFileSync(WEB_MANIFEST_PATH, "utf8"));
  const { trust, trustSha256 } = loadTrust();
  const problems = await checkWebManifest({
    manifest,
    trust,
    trustSha256,
    fetchFn: globalThis.fetch,
    eas: easClient({ token: process.env.EXPO_TOKEN }),
  });
  if (problems.length) {
    console.error(
      "Android release manifest failed verification; refusing to build a site with a download link:",
    );
    for (const p of problems) console.error(`  - ${p}`);
    console.error(
      'Fix the release, or reset apps/web/src/androidRelease.manifest.json to {"schema":1,"release":null}.',
    );
    return 1;
  }
  console.log(
    manifest.release
      ? `Android release ${manifest.release.versionName} re-verified.`
      : "No verified Android release: the site shows 'Android app coming soon'.",
  );
  return 0;
}

if (import.meta.url === `file://${process.argv[1]}`) main().then((c) => process.exit(c));
