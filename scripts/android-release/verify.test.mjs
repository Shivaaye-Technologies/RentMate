// node --test scripts/android-release/verify.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { inspectApk } from "./apk.mjs";
import { checkWebManifest, manifestProblems } from "./check-web-manifest.mjs";
import { EAS_GRAPHQL_URL, EasError, easBuildEvidence, easClient } from "./eas.mjs";
import { buildApk, buildZip, buildManifestXml, hasOpenssl, makeSigner, signZip } from "./testkit.mjs";
import {
  gitCommitProblem,
  loadTrust,
  localGit,
  PACKAGE,
  PLAY_DISABLED,
  PLAY_URL,
  verifyRelease,
  WEB_MANIFEST_PATH,
} from "./verify.mjs";

const skip = hasOpenssl() ? false : "openssl is needed to create throwaway test keys";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const GH = "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk";

const signer = skip ? null : makeSigner("rsa", "RentMate Release Test");
const other = skip ? null : makeSigner("rsa", "Someone Else");
const ec = skip ? null : makeSigner("ec", "RentMate EC Test");

const PROJECT = "8b134aa5-6f2c-4741-90d9-05d03dae3662";
const BUILD = "3f1c2b8e-1d2a-4c5b-9e7f-0a1b2c3d4e5f";
const OTHER_BUILD = "00000000-0000-4000-8000-000000000000";
const COMMIT = "0123456789abcdef0123456789abcdef01234567";
const OTHER_COMMIT = "fedcba9876543210fedcba9876543210fedcba98";
const ART = (id) => `https://expo.dev/artifacts/eas/${id}.apk`;

const trustFor = (...certs) => ({
  package: PACKAGE,
  trustedCertSha256: certs,
  eas: {
    accountName: "shivaaye-technologies",
    projectId: PROJECT,
    projectSlug: "rentmate",
    allowedProfiles: ["release-apk"],
    neverTrustProfiles: ["development", "Development", "preview", "staging", "Staging"],
  },
  neverTrust: { "60a12fd8cee760c3c4fa61accf3ff0af44a2f8c9ceb491391df97111eaabdc44": "internal" },
  github: { owner: "Shivaaye-Technologies", repo: "RentMate" },
});
const certOf = (apk) => {
  try {
    return inspectApk(apk).signature.certSha256;
  } catch {
    return signer.certSha256;
  }
};
/** EAS's record of a build, as the GraphQL API returns it, plus EAS's own copy of the artifact. */
const easRecord = ({ apk, artifact = apk, ...over } = {}) => ({
  build: {
    id: BUILD,
    status: "FINISHED",
    platform: "ANDROID",
    buildProfile: "release-apk",
    distribution: "STORE",
    appVersion: "1.0.0",
    appBuildVersion: "5",
    gitCommitHash: COMMIT,
    artifacts: { buildUrl: ART(over.id ?? BUILD) },
    project: {
      __typename: "App",
      id: PROJECT,
      slug: "rentmate",
      ownerAccount: { name: "shivaaye-technologies" },
    },
    ...over,
  },
  artifact,
});
/** A stand-in for the authenticated EAS client: serves the given records by build ID and nothing else. */
const fakeEas = (...records) => ({
  async getBuild(id) {
    const r = records.find((x) => x.build.id === id) ?? records.find((x) => x.lookupAs === id);
    if (!r) throw new EasError("not_found", `EAS has no build ${id}`);
    return r.build;
  },
  async downloadArtifact(url) {
    const r = records.find((x) => x.build.artifacts?.buildUrl === url);
    if (!r || !Buffer.isBuffer(r.artifact)) throw new EasError("http", "HTTP 404");
    return r.artifact;
  },
});
const easFor = (apk, over = {}) => fakeEas(easRecord({ apk, ...over }));
const gitOk = (c) => ({ exists: c === COMMIT, reachable: c === COMMIT });
/** A fetch that serves `files` (url -> Buffer | string | status number) and fails for anything else. */
const fakeFetch = (files) => async (url) => {
  const v = files[url];
  if (v === undefined) throw new Error("getaddrinfo ENOTFOUND");
  if (typeof v === "number") return new Response("nope", { status: v });
  return new Response(v, { status: 200 });
};
const expected = (over = {}) => ({ versionName: "1.0.0", versionCode: 5, channel: "apk", url: GH, ...over });
const failed = (r) => r.checks.filter((c) => !c.ok).map((c) => c.id);
/** The trust file with this exact APK approved for a version, as the founder would record it from the build output. */
const approve = (trust, apk, over = {}) => ({
  ...trust,
  approvedReleases: [
    ...(trust.approvedReleases ?? []),
    {
      versionName: "1.0.0",
      versionCode: 5,
      channel: "apk",
      package: PACKAGE,
      easBuildId: BUILD,
      gitCommit: COMMIT,
      apkSha256: sha(apk),
      signingCertSha256: certOf(apk),
      approvedBy: "Release Approver",
      approvedAt: "2026-12-03",
      ...over,
    },
  ],
});
/**
 * verifyRelease with the release approved in the trust file and the operator's expected hash both taken from the
 * genuine build (the normal, correct procedure), unless a test overrides them.
 */
const verify = ({ apk, trust, expected: e = expected(), approved = true, eas, gitFn = gitOk, ...rest }) =>
  verifyRelease({
    apk,
    trust:
      approved && apk
        ? approve(trust, apk, { versionName: e.versionName, versionCode: e.versionCode })
        : trust,
    expected: { apkSha256: apk ? sha(apk) : undefined, ...e },
    eas:
      eas ??
      (apk ? easFor(apk, { appVersion: e.versionName, appBuildVersion: String(e.versionCode) }) : undefined),
    gitFn,
    ...rest,
  });

describe("APK release verification", { skip }, () => {
  it("passes a genuine release end to end and writes a manifest", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      trustSha256: "t".repeat(64),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), []);
    assert.equal(r.ok, true);
    assert.equal(r.manifest.release.apkSha256, sha(apk));
    assert.equal(r.manifest.release.signingCertSha256, signer.certSha256);
    assert.equal(r.manifest.release.versionCode, 5);
    assert.equal(r.manifest.release.signatureScheme, "v2");
  });

  it("verifies v3 and ECDSA signatures too", async () => {
    const apk = buildApk({ signers: [{ signer: ec }], scheme: "v3" });
    const info = inspectApk(apk);
    assert.equal(info.signature.scheme, "v3");
    assert.equal(info.signature.certSha256, ec.certSha256);
    assert.deepEqual(info.manifest, { package: PACKAGE, versionCode: 5, versionName: "1.0.0" });
  });

  it("rejects a tampered APK (a byte changed after signing)", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const i = apk.indexOf(Buffer.from("fake classes"));
    apk[i] ^= 0x20;
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.equal(r.ok, false);
    assert.match(r.checks.find((c) => c.id === "signature_valid").detail, /content_digest/);
    assert.equal(r.manifest, null);
  });

  it("rejects an APK with an extra file appended into the signed region", async () => {
    const zip = buildZip([
      {
        name: "AndroidManifest.xml",
        data: buildManifestXml({ packageName: PACKAGE, versionCode: 5, versionName: "1.0.0" }),
      },
    ]);
    const apk = signZip(zip, { signers: [{ signer }] });
    const evil = buildZip([
      {
        name: "AndroidManifest.xml",
        data: buildManifestXml({ packageName: PACKAGE, versionCode: 5, versionName: "1.0.0" }),
      },
      { name: "evil.dex", data: Buffer.from("payload") },
    ]);
    // Reuse the genuine signing block on different contents.
    const block = apk.subarray(zip.body.length, apk.length - zip.cd.length - zip.eocd.length);
    const eocd = Buffer.from(evil.eocd);
    eocd.writeUInt32LE(evil.body.length + block.length, 16);
    const forged = Buffer.concat([evil.body, block, evil.cd, eocd]);
    assert.throws(
      () => inspectApk(forged),
      (e) => e.code === "content_digest",
    );
  });

  it("rejects a corrupted signature", () => {
    const apk = buildApk({ signers: [{ signer }], corruptSignature: true });
    assert.throws(
      () => inspectApk(apk),
      (e) => e.code === "bad_signature",
    );
  });

  it("rejects a trusted certificate attached to someone else's signing key", () => {
    // Signed by `other`, but carrying the trusted release certificate.
    const apk = buildApk({ signers: [{ signer: other, certOf: signer }] });
    assert.throws(
      () => inspectApk(apk),
      (e) => e.code === "cert_key_mismatch",
    );
  });

  it("rejects a valid APK signed with a different (untrusted) certificate", async () => {
    const apk = buildApk({ signers: [{ signer: other }] });
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), ["signer_trusted"]);
  });

  it("never trusts the internal EAS key or the public debug key, even if listed as trusted", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = trustFor(signer.certSha256);
    trust.neverTrust[signer.certSha256] = "internal builds";
    const r = await verify({ apk, trust, expected: expected(), fetchFn: fakeFetch({ [GH]: apk }) });
    assert.ok(failed(r).includes("trust_configured"));
    assert.ok(failed(r).includes("signer_trusted"));
  });

  it("fails closed when no release certificate is trusted yet (today's configuration)", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const { trust } = loadTrust();
    assert.deepEqual(trust.trustedCertSha256, []);
    assert.deepEqual(trust.approvedReleases, []);
    const r = await verify({
      apk,
      trust,
      approved: false,
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.equal(r.ok, false);
    assert.ok(failed(r).includes("trust_configured"));
    assert.ok(failed(r).includes("approved_release"));
    assert.ok(failed(r).includes("apk_sha256"));
  });

  it("rejects an incorrect package id", async () => {
    const apk = buildApk({ signers: [{ signer }], packageName: "com.shivaayetechnologies.rentmate.debug" });
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), ["package_id"]);
  });

  it("rejects a version or versionCode that is not the intended release", async () => {
    const apk = buildApk({ signers: [{ signer }], versionCode: 4, versionName: "0.9.0" });
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    // EAS's artifact (the same file) also carries the wrong version.
    assert.deepEqual(failed(r), ["version_name", "version_code", "eas_build_record"]);
  });

  it("rejects an incorrect expected hash", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected({ apkSha256: "0".repeat(64) }),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), ["apk_sha256"]);
  });

  it("rejects missing metadata and a missing APK", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await verify({
      apk,
      trust: trustFor(signer.certSha256),
      expected: { channel: "apk", url: GH },
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.ok(failed(r).includes("release_metadata"));
    const none = await verify({ apk: null, trust: trustFor(signer.certSha256), expected: expected() });
    assert.ok(failed(none).includes("apk_present"));
    assert.equal(none.manifest, null);
  });

  it("rejects unsigned, multi-signer and duplicate-entry APKs", () => {
    assert.throws(
      () => inspectApk(buildApk({ unsigned: true })),
      (e) => e.code === "unsigned",
    );
    assert.throws(
      () => inspectApk(buildApk({ signers: [{ signer }, { signer: other }] })),
      (e) => e.code === "multiple_signers",
    );
    const dup = buildApk({
      signers: [{ signer }],
      extraFiles: [{ name: "classes.dex", data: Buffer.from("second") }],
    });
    assert.throws(
      () => inspectApk(dup),
      (e) => e.code === "zip_duplicate",
    );
    assert.throws(
      () => inspectApk(Buffer.from("not an apk at all, just text")),
      (e) => e.code === "not_zip",
    );
  });

  it("rejects inaccessible or mismatched release URLs", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = trustFor(signer.certSha256);
    const run = (fetchFn, over) => verify({ apk, trust, expected: expected(over), fetchFn });
    assert.deepEqual(failed(await run(fakeFetch({ [GH]: 404 }))), ["publicly_available"]);
    assert.deepEqual(failed(await run(fakeFetch({}))), ["publicly_available"]);
    assert.deepEqual(
      failed(await run(fakeFetch({ [GH]: buildApk({ signers: [{ signer }], versionCode: 6 }) }))),
      ["publicly_available"],
    );
    assert.deepEqual(failed(await run(undefined)), ["publicly_available"]);
    for (const url of [
      "https://github.com/someone/RentMate/releases/download/v1.0.0/rentmate.apk",
      "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v0.9.0/rentmate.apk",
      "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-staging.apk",
      "https://expo.dev/artifacts/eas/abc.apk",
      "http://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate.apk",
    ]) {
      assert.deepEqual(
        failed(await run(fakeFetch({ [url]: apk }), { url })),
        ["official_url", "publicly_available"],
        url,
      );
    }
  });

  it("disables Google Play links, for RentMate's own listing and for unrelated ones", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = trustFor(signer.certSha256);
    for (const url of [PLAY_URL, "https://play.google.com/store/apps/details?id=com.other.app"]) {
      // Even a public listing that shows the package proves nothing about the file Play distributes.
      const files = {
        [url]: `<html>RentMate ${PACKAGE}</html>`,
        [`${url}&hl=en_US`]: `<html>${PACKAGE}</html>`,
      };
      const r = await verify({
        apk,
        trust,
        expected: expected({ channel: "play", url }),
        fetchFn: fakeFetch(files),
      });
      assert.equal(r.ok, false, url);
      assert.equal(r.manifest, null);
      assert.deepEqual(failed(r), ["channel_supported", "official_url", "publicly_available"], url);
      assert.equal(r.checks.find((c) => c.id === "channel_supported").detail, PLAY_DISABLED);
    }
  });
});

describe("the APK hash must come from a trusted, independent record", { skip }, () => {
  const run = (apk, opts) =>
    verifyRelease({
      apk,
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
      eas: easFor(apk),
      gitFn: gitOk,
      ...opts,
    });

  it("fails when the operator gives no expected hash, or a malformed one", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = approve(trustFor(signer.certSha256), apk);
    for (const apkSha256 of [undefined, "", "XYZ", sha(apk).toUpperCase().slice(0, 63), `${sha(apk)}00`]) {
      const r = await run(apk, { trust, expected: expected({ apkSha256 }) });
      assert.deepEqual(failed(r), ["apk_sha256"], String(apkSha256));
      assert.equal(r.manifest, null);
    }
  });

  it("fails when the trust file approves no release for this version (a computed hash is not proof)", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await run(apk, {
      trust: trustFor(signer.certSha256),
      expected: expected({ apkSha256: sha(apk) }),
    });
    assert.deepEqual(failed(r), [
      "approved_release",
      "apk_sha256",
      "signer_trusted",
      "eas_build_record",
      "source_commit",
    ]);
  });

  it("fails when the file is not the approved release, even if the operator's hash agrees with the approval", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    // Same signer and version, different bytes.
    const genuineBuild = buildApk({
      signers: [{ signer }],
      extraFiles: [{ name: "assets/build.txt", data: Buffer.from("genuine build") }],
    });
    assert.notEqual(sha(apk), sha(genuineBuild));
    const trust = approve(trustFor(signer.certSha256), genuineBuild);
    const r = await run(apk, {
      trust,
      expected: expected({ apkSha256: sha(genuineBuild) }),
      eas: easFor(genuineBuild),
    });
    assert.deepEqual(failed(r), ["apk_sha256"]);
    assert.match(r.checks.find((c) => c.id === "apk_sha256").detail, /is not the approved release/);
  });

  it("fails when the operator's hash and the approved hash disagree", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = approve(trustFor(signer.certSha256), apk);
    const r = await run(apk, { trust, expected: expected({ apkSha256: "1".repeat(64) }) });
    assert.deepEqual(failed(r), ["apk_sha256"]);
  });

  it("refuses free-text evidence: an operator's claim about where the hash came from is not accepted", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    for (const hashSource of [`sha256sum of ${GH}`, "EAS build 123 artifact SHA-256"]) {
      const trust = approve(trustFor(signer.certSha256), apk, { hashSource });
      const r = await run(apk, { trust, expected: expected({ apkSha256: sha(apk) }) });
      assert.deepEqual(
        failed(r),
        ["approved_release", "apk_sha256", "signer_trusted", "eas_build_record", "source_commit"],
        hashSource,
      );
      assert.match(
        r.checks.find((c) => c.id === "approved_release").detail,
        /unsupported fields: hashSource/,
      );
    }
  });

  it("refuses incomplete, malformed or ambiguous approvals", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const base = trustFor(signer.certSha256);
    for (const over of [
      { approvedBy: "" },
      { approvedBy: undefined },
      { approvedAt: "yesterday" },
      { approvedAt: undefined },
      { easBuildId: "build 123" },
      { easBuildId: undefined },
      { gitCommit: "main" },
      { gitCommit: COMMIT.toUpperCase() },
      { signingCertSha256: "not-a-cert" },
      { package: "com.shivaayetechnologies.rentmate.debug" },
      { apkSha256: "not-a-hash" },
      { channel: "play" },
      { versionCode: 6 },
    ]) {
      const r = await run(apk, {
        trust: approve(base, apk, over),
        expected: expected({ apkSha256: sha(apk) }),
      });
      assert.ok(failed(r).includes("approved_release"), JSON.stringify(over));
      assert.equal(r.manifest, null);
    }
    const twice = approve(approve(base, apk), apk);
    const r = await run(apk, { trust: twice, expected: expected({ apkSha256: sha(apk) }) });
    assert.ok(failed(r).includes("approved_release"));
  });

  it("fails when the verification source is unreachable or serves another file", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = approve(trustFor(signer.certSha256), apk);
    const e = expected({ apkSha256: sha(apk) });
    const other500 = async () => new Response("boom", { status: 500 });
    const timeout = async () => {
      throw new Error("The operation was aborted due to timeout");
    };
    const mismatched = buildApk({
      signers: [{ signer }],
      extraFiles: [{ name: "assets/build.txt", data: Buffer.from("another build") }],
    });
    for (const fetchFn of [
      fakeFetch({ [GH]: 404 }),
      other500,
      timeout,
      fakeFetch({ [GH]: mismatched }),
      undefined,
    ]) {
      const r = await run(apk, { trust, expected: e, fetchFn });
      assert.deepEqual(failed(r), ["publicly_available"]);
      assert.equal(r.manifest, null);
    }
  });

  it("passes only when approval, operator hash, file, signer and live asset all agree", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await run(apk, {
      trust: approve(trustFor(signer.certSha256), apk),
      trustSha256: "t".repeat(64),
      expected: expected({ apkSha256: sha(apk) }),
    });
    assert.deepEqual(failed(r), []);
    assert.equal(r.manifest.release.approvedBy, "Release Approver");
    assert.equal(r.manifest.release.apkSha256, sha(apk));
  });
});

describe("website build gate", { skip }, () => {
  const genuine = async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = approve(trustFor(signer.certSha256), apk);
    const r = await verifyRelease({
      apk,
      trust,
      trustSha256: "a".repeat(64),
      expected: expected({ apkSha256: sha(apk) }),
      fetchFn: fakeFetch({ [GH]: apk }),
      eas: easFor(apk),
      gitFn: gitOk,
    });
    assert.ok(r.ok, JSON.stringify(failed(r)));
    return { apk, trust, manifest: r.manifest, eas: easFor(apk) };
  };

  it("the committed manifest has no release, so the site shows 'coming soon'", async () => {
    const manifest = JSON.parse(readFileSync(WEB_MANIFEST_PATH, "utf8"));
    assert.deepEqual(manifest, { schema: 1, release: null });
    const { trust, trustSha256 } = loadTrust();
    assert.deepEqual(await checkWebManifest({ manifest, trust, trustSha256 }), []);
  });

  it("re-verifies a genuine release from the live URL", async () => {
    const { apk, trust, manifest, eas } = await genuine();
    assert.deepEqual(
      await checkWebManifest({
        manifest,
        trust,
        trustSha256: "a".repeat(64),
        fetchFn: fakeFetch({ [GH]: apk }),
        eas,
      }),
      [],
    );
  });

  it("refuses hand-edited manifests, changed trust files and swapped files", async () => {
    const { apk, trust, manifest, eas } = await genuine();
    const tA = "a".repeat(64);
    // A flag alone is not enough: a manifest naming an untrusted signer fails.
    const forged = structuredClone(manifest);
    forged.release.signingCertSha256 = other.certSha256;
    assert.ok(manifestProblems(forged, trust, tA).includes("signer is not trusted"));
    // Trust file changed since verification.
    assert.ok(manifestProblems(manifest, trust, "b".repeat(64)).some((p) => /trust file changed/.test(p)));
    // A check marked failed or missing.
    const partial = structuredClone(manifest);
    delete partial.release.checks.publicly_available;
    assert.ok(manifestProblems(partial, trust, tA).includes("not every verification check passed"));
    // The URL now serves a different (validly signed, but different) file.
    const swapped = buildApk({ signers: [{ signer }], versionCode: 6, versionName: "1.0.0" });
    const p = await checkWebManifest({
      manifest,
      trust,
      trustSha256: tA,
      fetchFn: fakeFetch({ [GH]: swapped }),
      eas,
    });
    assert.ok(p.includes("published file differs from the verified APK"));
    // The URL is gone.
    assert.ok(
      (
        await checkWebManifest({ manifest, trust, trustSha256: tA, fetchFn: fakeFetch({ [GH]: 404 }), eas })
      )[0].match(/not publicly downloadable/),
    );
    void apk;
  });

  it("refuses a manifest whose release is not approved in the current trust file, or that points at Play", async () => {
    const { trust, manifest } = await genuine();
    const tA = "a".repeat(64);
    // The approval was removed from the trust file after verification.
    const revoked = { ...trust, approvedReleases: [] };
    assert.ok(manifestProblems(manifest, revoked, tA).some((p) => /approval: no approved release/.test(p)));
    // The manifest's hash was edited to another (validly formatted) value.
    const edited = structuredClone(manifest);
    edited.release.apkSha256 = "c".repeat(64);
    assert.ok(manifestProblems(edited, trust, tA).includes("apkSha256 is not the approved release hash"));
    // A hand-written Play manifest is refused whatever it claims.
    const play = structuredClone(manifest);
    play.release.channel = "play";
    play.release.url = PLAY_URL;
    assert.ok(manifestProblems(play, trust, tA).includes(PLAY_DISABLED));
  });
});

describe("release trust: independent EAS build evidence", { skip }, () => {
  const base = () => {
    const apk = buildApk({ signers: [{ signer }] });
    return { apk, trust: approve(trustFor(signer.certSha256), apk) };
  };
  const run = (apk, trust, opts = {}) =>
    verifyRelease({
      apk,
      trust,
      trustSha256: "a".repeat(64),
      expected: expected({ apkSha256: sha(apk) }),
      fetchFn: fakeFetch({ [GH]: apk }),
      eas: easFor(apk),
      gitFn: gitOk,
      ...opts,
    });

  it("records the EAS build ID, source commit, profile and EAS artifact hash in the manifest", async () => {
    const { apk, trust } = base();
    const r = await run(apk, trust);
    assert.deepEqual(failed(r), []);
    assert.equal(r.manifest.release.easBuildId, BUILD);
    assert.equal(r.manifest.release.gitCommit, COMMIT);
    assert.equal(r.manifest.release.easBuildProfile, "release-apk");
    assert.equal(r.manifest.release.easArtifactSha256, sha(apk));
    assert.equal(r.manifest.release.signingCertSha256, signer.certSha256);
    assert.equal(r.manifest.release.checks.eas_build_record, true);
    assert.equal(r.manifest.release.checks.source_commit, true);
  });

  it("fails closed when EAS evidence is missing or cannot be authenticated", async () => {
    const { apk, trust } = base();
    const graphql = (status, body) => async () => new Response(JSON.stringify(body), { status });
    const clients = {
      none: undefined,
      "no token": easClient({ token: undefined, fetchFn: graphql(200, {}) }),
      "empty token": easClient({ token: "", fetchFn: graphql(200, {}) }),
      401: easClient({ token: "t", fetchFn: graphql(401, { error: "unauthorized" }) }),
      403: easClient({ token: "t", fetchFn: graphql(403, {}) }),
      500: easClient({ token: "t", fetchFn: graphql(500, {}) }),
      "graphql error": easClient({ token: "t", fetchFn: graphql(200, { errors: [{ message: "denied" }] }) }),
      "no build": easClient({ token: "t", fetchFn: graphql(200, { data: { builds: { byId: null } } }) }),
      "network down": easClient({
        token: "t",
        fetchFn: async () => {
          throw new Error("CONNECT tunnel failed, response 403");
        },
      }),
      "not api.expo.dev": easClient({
        token: "t",
        url: "https://evil.example/graphql",
        fetchFn: graphql(200, { data: { builds: { byId: easRecord({ apk }).build } } }),
      }),
      "http endpoint": easClient({
        token: "t",
        url: "http://api.expo.dev/graphql",
        fetchFn: graphql(200, { data: { builds: { byId: easRecord({ apk }).build } } }),
      }),
    };
    for (const [name, eas] of Object.entries(clients)) {
      const r = await run(apk, trust, { eas });
      assert.deepEqual(failed(r), ["eas_build_record"], name);
      assert.equal(r.manifest, null, name);
    }
  });

  it("asks api.expo.dev for the build with the token in a header, and fetches the artifact only from expo.dev", async () => {
    const { apk, trust } = base();
    const calls = [];
    const fetchFn = async (url, init) => {
      calls.push({ url, init });
      if (url === EAS_GRAPHQL_URL)
        return new Response(JSON.stringify({ data: { builds: { byId: easRecord({ apk }).build } } }));
      if (url === ART(BUILD)) return new Response(apk);
      return new Response("no", { status: 404 });
    };
    const r = await run(apk, trust, { eas: easClient({ token: "secret-token", fetchFn }) });
    assert.deepEqual(failed(r), []);
    const q = calls.find((c) => c.url === EAS_GRAPHQL_URL);
    assert.equal(q.init.method, "POST");
    assert.equal(q.init.headers.authorization, "Bearer secret-token");
    assert.deepEqual(JSON.parse(q.init.body).variables, { id: BUILD });
    assert.ok(!q.init.body.includes("secret-token"));
    // An artifact URL on another host is refused before any download.
    const offHost = fakeEas(easRecord({ apk, artifacts: { buildUrl: "https://evil.example/app.apk" } }));
    const r2 = await run(apk, trust, { eas: offHost });
    assert.deepEqual(failed(r2), ["eas_build_record"]);
    assert.match(r2.checks.find((c) => c.id === "eas_build_record").detail, /not on expo\.dev/);
    await assert.rejects(
      easClient({ token: "t", fetchFn }).downloadArtifact("https://evil.example/app.apk"),
      (e) => e.code === "bad_artifact_host",
    );
  });

  it("rejects a wrong build ID", async () => {
    const { apk } = base();
    // The approval names a build EAS does not have.
    const t1 = approve(trustFor(signer.certSha256), apk, { easBuildId: OTHER_BUILD });
    const r1 = await run(apk, t1);
    assert.deepEqual(failed(r1), ["eas_build_record"]);
    assert.match(r1.checks.find((c) => c.id === "eas_build_record").detail, /not_found/);
    // EAS answers for the approved ID with a record of another build.
    const t2 = approve(trustFor(signer.certSha256), apk);
    const liar = fakeEas({ ...easRecord({ apk, id: OTHER_BUILD }), lookupAs: BUILD });
    assert.deepEqual(failed(await run(apk, t2, { eas: liar })), ["eas_build_record"]);
  });

  it("rejects a wrong source commit", async () => {
    const { apk, trust } = base();
    // The approval says one commit, EAS built another.
    const r1 = await run(apk, trust, { eas: easFor(apk, { gitCommitHash: OTHER_COMMIT }) });
    assert.deepEqual(failed(r1), ["eas_build_record"]);
    // Approval and EAS agree, but the commit is not in this repository's history.
    const t2 = approve(trustFor(signer.certSha256), apk, { gitCommit: OTHER_COMMIT });
    const r2 = await run(apk, t2, { eas: easFor(apk, { gitCommitHash: OTHER_COMMIT }) });
    assert.deepEqual(failed(r2), ["source_commit"]);
    // It exists (for example on an unmerged branch) but is not in the checked-out history.
    const r3 = await run(apk, trust, { gitFn: () => ({ exists: true, reachable: false }) });
    assert.deepEqual(failed(r3), ["source_commit"]);
    // No git available: fail closed.
    assert.deepEqual(failed(await run(apk, trust, { gitFn: undefined })), ["source_commit"]);
    assert.match(gitCommitProblem("main", gitOk), /no valid source commit/);
  });

  it("rejects a wrong artifact: EAS's file is not the approved and published one", async () => {
    const { apk, trust } = base();
    const otherBuild = buildApk({
      signers: [{ signer }],
      extraFiles: [{ name: "assets/build.txt", data: Buffer.from("another build") }],
    });
    // Approval, operator, local file and GitHub asset agree with each other, but EAS built something else.
    const r1 = await run(apk, trust, { eas: easFor(otherBuild) });
    assert.deepEqual(failed(r1), ["eas_build_record"]);
    assert.match(r1.checks.find((c) => c.id === "eas_build_record").detail, /not the approved hash/);
    // EAS's artifact is signed by someone else.
    const r2 = await run(apk, trust, { eas: easFor(buildApk({ signers: [{ signer: other }] })) });
    assert.deepEqual(failed(r2), ["eas_build_record"]);
    // EAS has no artifact, or it cannot be downloaded.
    assert.deepEqual(failed(await run(apk, trust, { eas: easFor(apk, { artifacts: {} }) })), [
      "eas_build_record",
    ]);
    assert.deepEqual(failed(await run(apk, trust, { eas: easFor(apk, { artifact: 404 }) })), [
      "eas_build_record",
    ]);
    // The approval records another certificate than the APK's.
    const t3 = approve(trustFor(signer.certSha256, other.certSha256), apk, {
      signingCertSha256: other.certSha256,
    });
    assert.deepEqual(failed(await run(apk, t3)), ["signer_trusted", "eas_build_record"]);
  });

  it("rejects builds that are unfinished, for another platform, project or owner, or from a profile not approved", async () => {
    const { apk, trust } = base();
    for (const over of [
      { status: "ERRORED" },
      { status: "IN_PROGRESS" },
      { platform: "IOS" },
      { appVersion: "1.0.1" },
      { appBuildVersion: "6" },
      { buildProfile: "preview" },
      { buildProfile: "staging" },
      { buildProfile: "production" },
      { project: { id: OTHER_BUILD, slug: "rentmate", ownerAccount: { name: "shivaaye-technologies" } } },
      { project: { id: PROJECT, slug: "rentmate", ownerAccount: { name: "someone-else" } } },
      { project: null },
    ]) {
      const r = await run(apk, trust, { eas: easFor(apk, over) });
      assert.deepEqual(failed(r), ["eas_build_record"], JSON.stringify(over));
    }
    // A profile listed as allowed is still refused when it is one of the internal profiles.
    const internal = structuredClone(trust);
    internal.eas.allowedProfiles = ["preview"];
    assert.deepEqual(failed(await run(apk, internal, { eas: easFor(apk, { buildProfile: "preview" }) })), [
      "eas_build_record",
    ]);
    // No profile approved at all (today's configuration).
    const none = structuredClone(trust);
    none.eas.allowedProfiles = [];
    assert.deepEqual(failed(await run(apk, none)), ["eas_build_record"]);
    // The trust file does not name the EAS project.
    const noProject = structuredClone(trust);
    delete noProject.eas;
    assert.deepEqual(failed(await run(apk, noProject)), ["eas_build_record"]);
  });

  it("rejects missing approvals", async () => {
    const { apk } = base();
    const unapproved = trustFor(signer.certSha256);
    const r = await run(apk, unapproved);
    for (const id of [
      "approved_release",
      "apk_sha256",
      "signer_trusted",
      "eas_build_record",
      "source_commit",
    ])
      assert.ok(failed(r).includes(id), id);
    for (const drop of [
      "approvedBy",
      "approvedAt",
      "easBuildId",
      "gitCommit",
      "signingCertSha256",
      "apkSha256",
    ]) {
      const t = approve(trustFor(signer.certSha256), apk);
      delete t.approvedReleases[0][drop];
      const r2 = await run(apk, t);
      assert.ok(failed(r2).includes("approved_release"), drop);
      assert.equal(r2.manifest, null, drop);
    }
    const e = await easBuildEvidence({
      approval: null,
      trust: trustFor(),
      versionName: "1.0.0",
      versionCode: 5,
      client: easFor(apk),
    });
    assert.deepEqual(e.problems, ["no approved release to check against EAS"]);
  });

  it("the committed trust file names RentMate's EAS project, approves no profile, and fails closed", async () => {
    const { trust } = loadTrust();
    assert.deepEqual(trust.eas.allowedProfiles, []);
    assert.equal(trust.eas.projectId, PROJECT);
    assert.equal(trust.eas.accountName, "shivaaye-technologies");
    assert.equal(trust.eas.projectSlug, "rentmate");
    for (const p of ["development", "preview", "staging"])
      assert.ok(trust.eas.neverTrustProfiles.includes(p));
    assert.ok(!JSON.stringify(trust).includes("hashSource"));
    const cfg = readFileSync(new URL("../../apps/mobile/app.config.ts", import.meta.url), "utf8");
    assert.ok(cfg.includes(`EAS_PROJECT_ID = "${trust.eas.projectId}"`));
    assert.ok(cfg.includes(`EXPO_OWNER = "${trust.eas.accountName}"`));
    const apk = buildApk({ signers: [{ signer }] });
    const r = await run(apk, trust);
    assert.equal(r.ok, false);
    assert.ok(failed(r).includes("eas_build_record"));
  });

  it("the local git check finds this repository's HEAD and refuses an unknown commit", () => {
    const head = localGit("HEAD").exists;
    assert.equal(head, true);
    const unknown = localGit("0".repeat(40));
    assert.deepEqual(unknown, { exists: false, reachable: false });
  });
});

describe("website build gate: modified trust files and altered manifests", { skip }, () => {
  const genuine = async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = approve(trustFor(signer.certSha256), apk);
    const r = await verifyRelease({
      apk,
      trust,
      trustSha256: "a".repeat(64),
      expected: expected({ apkSha256: sha(apk) }),
      fetchFn: fakeFetch({ [GH]: apk }),
      eas: easFor(apk),
      gitFn: gitOk,
    });
    assert.ok(r.ok);
    return { apk, trust, manifest: r.manifest, tA: "a".repeat(64) };
  };

  it("refuses altered manifests", async () => {
    const { trust, manifest, tA } = await genuine();
    const alter = (f) => {
      const m = structuredClone(manifest);
      f(m.release);
      return manifestProblems(m, trust, tA);
    };
    assert.ok(
      alter((r) => (r.easBuildId = OTHER_BUILD)).includes("easBuildId is not the approved EAS build"),
    );
    assert.ok(alter((r) => delete r.easBuildId).includes("easBuildId is not the approved EAS build"));
    assert.ok(
      alter((r) => (r.gitCommit = OTHER_COMMIT)).includes("gitCommit is not the approved source commit"),
    );
    assert.ok(
      alter((r) => (r.easArtifactSha256 = "d".repeat(64))).includes(
        "the recorded EAS artifact hash is not the approved hash",
      ),
    );
    assert.ok(
      alter((r) => (r.signingCertSha256 = other.certSha256)).includes(
        "signingCertSha256 is not the approved certificate",
      ),
    );
    for (const k of ["eas_build_record", "source_commit"]) {
      assert.ok(alter((r) => delete r.checks[k]).includes("not every verification check passed"), k);
      assert.ok(alter((r) => (r.checks[k] = false)).includes("not every verification check passed"), k);
    }
  });

  it("refuses a modified trust file", async () => {
    const { trust, manifest, tA } = await genuine();
    // Any change at all is caught by the trust file hash recorded at verification time.
    assert.ok(manifestProblems(manifest, trust, "b".repeat(64)).some((p) => /trust file changed/.test(p)));
    // Even with a matching hash, the content is re-checked against the manifest.
    const edit = (f) => {
      const t = structuredClone(trust);
      f(t);
      return manifestProblems(manifest, t, tA);
    };
    assert.ok(
      edit((t) => (t.approvedReleases[0].easBuildId = OTHER_BUILD)).includes(
        "easBuildId is not the approved EAS build",
      ),
    );
    assert.ok(
      edit((t) => (t.approvedReleases[0].gitCommit = OTHER_COMMIT)).includes(
        "gitCommit is not the approved source commit",
      ),
    );
    assert.ok(
      edit((t) => (t.approvedReleases[0].hashSource = "trust me")).some((p) => /unsupported fields/.test(p)),
    );
    assert.ok(
      edit((t) => (t.eas.allowedProfiles = [])).includes(
        "no EAS build profile is approved for public release",
      ),
    );
    assert.ok(edit((t) => (t.trustedCertSha256 = [])).includes("signer is not trusted"));
    assert.ok(edit((t) => (t.approvedReleases = [])).some((p) => /no approved release/.test(p)));
  });

  it("re-checks EAS at build time and fails closed without EAS evidence", async () => {
    const { apk, trust, manifest, tA } = await genuine();
    const ok = { manifest, trust, trustSha256: tA, fetchFn: fakeFetch({ [GH]: apk }) };
    assert.deepEqual(await checkWebManifest({ ...ok, eas: easFor(apk) }), []);
    const noEas = await checkWebManifest({ ...ok, eas: undefined });
    assert.ok(noEas.length > 0 && noEas.every((p) => p.startsWith("EAS: ")), JSON.stringify(noEas));
    const noToken = await checkWebManifest({ ...ok, eas: easClient({ token: undefined }) });
    assert.match(noToken[0], /EXPO_TOKEN is not set/);
    const otherArtifact = buildApk({
      signers: [{ signer }],
      extraFiles: [{ name: "assets/build.txt", data: Buffer.from("rebuilt") }],
    });
    const changed = await checkWebManifest({ ...ok, eas: easFor(otherArtifact) });
    assert.ok(changed.some((p) => /not the approved hash/.test(p)));
    const wrongCommit = await checkWebManifest({ ...ok, eas: easFor(apk, { gitCommitHash: OTHER_COMMIT }) });
    assert.ok(wrongCommit.some((p) => /source commit/.test(p)));
  });
});

describe("release trust files have code owners", () => {
  const root = new URL("../../", import.meta.url);
  const owners = readFileSync(new URL(".github/CODEOWNERS", root), "utf8")
    .split("\n")
    .filter((l) => l.trim() && !l.startsWith("#"))
    .map((l) => l.trim().split(/\s+/));

  it("names an owner for the trust data, the website manifest, the verifier and CODEOWNERS itself", () => {
    const owned = new Map(owners.map(([path, ...who]) => [path, who]));
    for (const path of [
      "/release/",
      "/apps/web/src/androidRelease.manifest.json",
      "/apps/web/src/androidRelease.ts",
      "/scripts/android-release/",
      "/.github/CODEOWNERS",
      "/docs/RELEASE_PROTECTION.md",
    ]) {
      assert.ok(owned.get(path)?.length, path);
      assert.ok(
        owned.get(path).every((o) => /^@[A-Za-z0-9-]+(\/[A-Za-z0-9._-]+)?$/.test(o)),
        path,
      );
    }
  });

  it("the protection document does not claim the rulesets are active", () => {
    const doc = readFileSync(new URL("docs/RELEASE_PROTECTION.md", root), "utf8");
    assert.match(doc, /Status: NOT VERIFIED/);
    assert.doesNotMatch(doc, /Status: (VERIFIED|ACTIVE)/);
  });
});
