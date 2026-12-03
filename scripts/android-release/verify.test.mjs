// node --test scripts/android-release/verify.test.mjs
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { describe, it } from "node:test";
import { inspectApk } from "./apk.mjs";
import { checkWebManifest, manifestProblems } from "./check-web-manifest.mjs";
import { buildApk, buildZip, buildManifestXml, hasOpenssl, makeSigner, signZip } from "./testkit.mjs";
import { loadTrust, PACKAGE, PLAY_URL, verifyRelease, WEB_MANIFEST_PATH } from "./verify.mjs";

const skip = hasOpenssl() ? false : "openssl is needed to create throwaway test keys";
const sha = (b) => createHash("sha256").update(b).digest("hex");
const GH = "https://github.com/Shivaaye-Technologies/RentMate/releases/download/v1.0.0/rentmate-1.0.0.apk";

const signer = skip ? null : makeSigner("rsa", "RentMate Release Test");
const other = skip ? null : makeSigner("rsa", "Someone Else");
const ec = skip ? null : makeSigner("ec", "RentMate EC Test");

const trustFor = (...certs) => ({
  package: PACKAGE,
  trustedCertSha256: certs,
  neverTrust: { "60a12fd8cee760c3c4fa61accf3ff0af44a2f8c9ceb491391df97111eaabdc44": "internal" },
  github: { owner: "Shivaaye-Technologies", repo: "RentMate" },
});
/** A fetch that serves `files` (url -> Buffer | string | status number) and fails for anything else. */
const fakeFetch = (files) => async (url) => {
  const v = files[url];
  if (v === undefined) throw new Error("getaddrinfo ENOTFOUND");
  if (typeof v === "number") return new Response("nope", { status: v });
  return new Response(v, { status: 200 });
};
const expected = (over = {}) => ({ versionName: "1.0.0", versionCode: 5, channel: "apk", url: GH, ...over });
const failed = (r) => r.checks.filter((c) => !c.ok).map((c) => c.id);

describe("APK release verification", { skip }, () => {
  it("passes a genuine release end to end and writes a manifest", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await verifyRelease({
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
    const r = await verifyRelease({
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
    const r = await verifyRelease({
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
    const r = await verifyRelease({ apk, trust, expected: expected(), fetchFn: fakeFetch({ [GH]: apk }) });
    assert.ok(failed(r).includes("trust_configured"));
    assert.ok(failed(r).includes("signer_trusted"));
  });

  it("fails closed when no release certificate is trusted yet (today's configuration)", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const { trust } = loadTrust();
    assert.deepEqual(trust.trustedCertSha256, []);
    const r = await verifyRelease({ apk, trust, expected: expected(), fetchFn: fakeFetch({ [GH]: apk }) });
    assert.equal(r.ok, false);
    assert.ok(failed(r).includes("trust_configured"));
  });

  it("rejects an incorrect package id", async () => {
    const apk = buildApk({ signers: [{ signer }], packageName: "com.shivaayetechnologies.rentmate.debug" });
    const r = await verifyRelease({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), ["package_id"]);
  });

  it("rejects a version or versionCode that is not the intended release", async () => {
    const apk = buildApk({ signers: [{ signer }], versionCode: 4, versionName: "0.9.0" });
    const r = await verifyRelease({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), ["version_name", "version_code"]);
  });

  it("rejects an incorrect expected hash", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await verifyRelease({
      apk,
      trust: trustFor(signer.certSha256),
      expected: expected({ apkSha256: "0".repeat(64) }),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.deepEqual(failed(r), ["apk_sha256"]);
  });

  it("rejects missing metadata and a missing APK", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const r = await verifyRelease({
      apk,
      trust: trustFor(signer.certSha256),
      expected: { channel: "apk", url: GH },
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    assert.ok(failed(r).includes("release_metadata"));
    const none = await verifyRelease({ apk: null, trust: trustFor(signer.certSha256), expected: expected() });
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
    const run = (fetchFn, over) => verifyRelease({ apk, trust, expected: expected(over), fetchFn });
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

  it("requires a Play listing to be public before its link is used", async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = trustFor(signer.certSha256);
    const listing = `${PLAY_URL}&hl=en_US`;
    const run = (files) =>
      verifyRelease({
        apk,
        trust,
        expected: expected({ channel: "play", url: PLAY_URL }),
        fetchFn: fakeFetch(files),
      });
    assert.deepEqual(failed(await run({ [listing]: 404 })), ["publicly_available"]);
    assert.deepEqual(
      failed(await run({ [listing]: "<html>We're sorry, the requested URL was not found</html>" })),
      ["publicly_available"],
    );
    assert.deepEqual(failed(await run({ [listing]: `<html>RentMate ${PACKAGE}</html>` })), []);
  });
});

describe("website build gate", { skip }, () => {
  const genuine = async () => {
    const apk = buildApk({ signers: [{ signer }] });
    const trust = trustFor(signer.certSha256);
    const r = await verifyRelease({
      apk,
      trust,
      trustSha256: "a".repeat(64),
      expected: expected(),
      fetchFn: fakeFetch({ [GH]: apk }),
    });
    return { apk, trust, manifest: r.manifest };
  };

  it("the committed manifest has no release, so the site shows 'coming soon'", async () => {
    const manifest = JSON.parse(readFileSync(WEB_MANIFEST_PATH, "utf8"));
    assert.deepEqual(manifest, { schema: 1, release: null });
    const { trust, trustSha256 } = loadTrust();
    assert.deepEqual(await checkWebManifest({ manifest, trust, trustSha256 }), []);
  });

  it("re-verifies a genuine release from the live URL", async () => {
    const { apk, trust, manifest } = await genuine();
    assert.deepEqual(
      await checkWebManifest({
        manifest,
        trust,
        trustSha256: "a".repeat(64),
        fetchFn: fakeFetch({ [GH]: apk }),
      }),
      [],
    );
  });

  it("refuses hand-edited manifests, changed trust files and swapped files", async () => {
    const { apk, trust, manifest } = await genuine();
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
    });
    assert.ok(p.includes("published file differs from the verified APK"));
    // The URL is gone.
    assert.ok(
      (
        await checkWebManifest({ manifest, trust, trustSha256: tA, fetchFn: fakeFetch({ [GH]: 404 }) })
      )[0].match(/not publicly downloadable/),
    );
    void apk;
  });
});
