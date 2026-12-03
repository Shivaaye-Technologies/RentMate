// Pure-Node APK inspection for release verification: ZIP layout, the binary AndroidManifest.xml (package, versionCode,
// versionName), and full APK Signature Scheme v2/v3 verification (signature over the signed data with the signer's
// public key, content digests recomputed over the whole file, certificate bound to that key). No Android SDK and no
// dependencies, so it also runs in Termux. Everything fails closed: anything unexpected throws ApkError.
import { createHash, createPublicKey, verify as cryptoVerify, X509Certificate } from "node:crypto";
import { inflateRawSync } from "node:zlib";

export class ApkError extends Error {
  constructor(code, message) {
    super(message);
    this.name = "ApkError";
    this.code = code;
  }
}

const fail = (code, message) => {
  throw new ApkError(code, message);
};

// ---------------------------------------------------------------- ZIP

const EOCD_SIG = 0x06054b50;
const CD_SIG = 0x02014b50;
const LOCAL_SIG = 0x04034b50;

/** Locates the End of Central Directory record; rejects ZIP64 and trailing data. */
export function readEocd(apk) {
  const min = Math.max(0, apk.length - 22 - 0xffff);
  for (let o = apk.length - 22; o >= min; o--) {
    if (apk.readUInt32LE(o) !== EOCD_SIG) continue;
    const commentLen = apk.readUInt16LE(o + 20);
    if (o + 22 + commentLen !== apk.length) continue;
    const entries = apk.readUInt16LE(o + 10);
    const cdSize = apk.readUInt32LE(o + 12);
    const cdOffset = apk.readUInt32LE(o + 16);
    if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff)
      fail("zip64", "ZIP64 APKs are not supported.");
    if (apk.readUInt16LE(o + 4) !== 0 || apk.readUInt16LE(o + 6) !== 0)
      fail("zip_multidisk", "Multi-disk ZIP.");
    if (cdOffset + cdSize !== o) fail("zip_layout", "Central directory does not end at the EOCD record.");
    return { eocdOffset: o, cdOffset, cdSize, entries };
  }
  return fail("not_zip", "Not a ZIP/APK file (no End of Central Directory record).");
}

/** Central directory entries; duplicate names are rejected (a classic APK confusion attack). */
export function readEntries(apk, eocd) {
  const out = new Map();
  let o = eocd.cdOffset;
  for (let i = 0; i < eocd.entries; i++) {
    if (o + 46 > eocd.eocdOffset || apk.readUInt32LE(o) !== CD_SIG)
      fail("zip_layout", "Corrupt central directory.");
    const method = apk.readUInt16LE(o + 10);
    const compressedSize = apk.readUInt32LE(o + 20);
    const size = apk.readUInt32LE(o + 24);
    const nameLen = apk.readUInt16LE(o + 28);
    const extraLen = apk.readUInt16LE(o + 30);
    const commentLen = apk.readUInt16LE(o + 32);
    const localOffset = apk.readUInt32LE(o + 42);
    const name = apk.subarray(o + 46, o + 46 + nameLen).toString("utf8");
    if (out.has(name)) fail("zip_duplicate", `Duplicate ZIP entry ${name}.`);
    out.set(name, { name, method, compressedSize, size, localOffset });
    o += 46 + nameLen + extraLen + commentLen;
  }
  if (o !== eocd.eocdOffset) fail("zip_layout", "Central directory size mismatch.");
  return out;
}

export function readEntry(apk, entry, limitBytes = 8 * 1024 * 1024) {
  const o = entry.localOffset;
  if (apk.readUInt32LE(o) !== LOCAL_SIG) fail("zip_layout", `Bad local header for ${entry.name}.`);
  const start = o + 30 + apk.readUInt16LE(o + 26) + apk.readUInt16LE(o + 28);
  const raw = apk.subarray(start, start + entry.compressedSize);
  if (entry.size > limitBytes) fail("zip_entry_too_large", `${entry.name} is too large.`);
  let data;
  if (entry.method === 0) data = raw;
  else if (entry.method === 8) data = inflateRawSync(raw, { maxOutputLength: limitBytes });
  else fail("zip_method", `Unsupported compression for ${entry.name}.`);
  if (data.length !== entry.size) fail("zip_layout", `Size mismatch for ${entry.name}.`);
  return data;
}

// ---------------------------------------------------------------- Binary XML (AndroidManifest.xml)

const RES_STRING_POOL = 0x0001;
const RES_XML = 0x0003;
const RES_XML_START_ELEMENT = 0x0102;
const RES_XML_RESOURCE_MAP = 0x0180;
const ATTR_VERSION_CODE = 0x0101021b;
const ATTR_VERSION_NAME = 0x0101021c;
const TYPE_STRING = 0x03;
const TYPE_INT_DEC = 0x10;
const TYPE_INT_HEX = 0x11;
const ANDROID_NS = "http://schemas.android.com/apk/res/android";

function readStringPool(buf, o) {
  const headerSize = buf.readUInt16LE(o + 2);
  const count = buf.readUInt32LE(o + 8);
  const flags = buf.readUInt32LE(o + 16);
  const stringsStart = o + buf.readUInt32LE(o + 20);
  const utf8 = (flags & 0x100) !== 0;
  const strings = [];
  for (let i = 0; i < count; i++) {
    let p = stringsStart + buf.readUInt32LE(o + headerSize + i * 4);
    if (utf8) {
      let n = buf[p++]; // utf16 length (skip)
      if (n & 0x80) p++;
      n = buf[p++];
      if (n & 0x80) n = ((n & 0x7f) << 8) | buf[p++];
      strings.push(buf.subarray(p, p + n).toString("utf8"));
    } else {
      let n = buf.readUInt16LE(p);
      p += 2;
      if (n & 0x8000) {
        n = ((n & 0x7fff) << 16) | buf.readUInt16LE(p);
        p += 2;
      }
      strings.push(buf.subarray(p, p + n * 2).toString("utf16le"));
    }
  }
  return strings;
}

/** package, versionCode and versionName of the root <manifest> element. Android attributes are matched by resource id. */
export function parseManifest(xml) {
  if (xml.length < 8 || xml.readUInt16LE(0) !== RES_XML)
    fail("manifest_format", "AndroidManifest.xml is not binary XML.");
  let strings = null;
  let resIds = [];
  for (let o = xml.readUInt16LE(2); o + 8 <= xml.length;) {
    const type = xml.readUInt16LE(o);
    const size = xml.readUInt32LE(o + 4);
    if (size < 8 || o + size > xml.length) fail("manifest_format", "Corrupt AndroidManifest.xml chunk.");
    if (type === RES_STRING_POOL) strings = readStringPool(xml, o);
    else if (type === RES_XML_RESOURCE_MAP) {
      const n = (size - xml.readUInt16LE(o + 2)) / 4;
      resIds = Array.from({ length: n }, (_, i) => xml.readUInt32LE(o + xml.readUInt16LE(o + 2) + i * 4));
    } else if (type === RES_XML_START_ELEMENT) {
      if (!strings) fail("manifest_format", "Manifest has no string pool.");
      const ext = o + xml.readUInt16LE(o + 2);
      const name = strings[xml.readUInt32LE(ext + 4)];
      if (name !== "manifest") fail("manifest_format", "The first element is not <manifest>.");
      const attrStart = ext + xml.readUInt16LE(ext + 8);
      const attrSize = xml.readUInt16LE(ext + 10);
      const attrCount = xml.readUInt16LE(ext + 12);
      const out = { package: null, versionCode: null, versionName: null };
      for (let i = 0; i < attrCount; i++) {
        const a = attrStart + i * attrSize;
        const nsIdx = xml.readUInt32LE(a);
        const nameIdx = xml.readUInt32LE(a + 4);
        const rawIdx = xml.readUInt32LE(a + 8);
        const dataType = xml[a + 15];
        const data = xml.readUInt32LE(a + 16);
        const ns = nsIdx === 0xffffffff ? null : strings[nsIdx];
        const attrName = strings[nameIdx];
        const resId = resIds[nameIdx];
        const str = dataType === TYPE_STRING ? strings[data] : rawIdx !== 0xffffffff ? strings[rawIdx] : null;
        if (ns === null && attrName === "package") out.package = str;
        else if (
          resId === ATTR_VERSION_CODE ||
          (resId === undefined && ns === ANDROID_NS && attrName === "versionCode")
        ) {
          if (dataType !== TYPE_INT_DEC && dataType !== TYPE_INT_HEX)
            fail("manifest_format", "versionCode is not an integer.");
          out.versionCode = data;
        } else if (
          resId === ATTR_VERSION_NAME ||
          (resId === undefined && ns === ANDROID_NS && attrName === "versionName")
        ) {
          out.versionName = str;
        }
      }
      return out;
    }
    o += size;
  }
  return fail("manifest_format", "No <manifest> element.");
}

// ---------------------------------------------------------------- APK Signature Scheme v2 / v3

const BLOCK_MAGIC = "APK Sig Block 42";
const SCHEME_IDS = { 0xf05368c0: "v3", 0x7109871a: "v2" };
// signature algorithm id -> [content digest, node hash, kind]
const ALGOS = {
  0x0101: ["sha256", "sha256", "rsa-pss"],
  0x0102: ["sha512", "sha512", "rsa-pss"],
  0x0103: ["sha256", "sha256", "rsa-pkcs1"],
  0x0104: ["sha512", "sha512", "rsa-pkcs1"],
  0x0201: ["sha256", "sha256", "ecdsa"],
  0x0202: ["sha512", "sha512", "ecdsa"],
};
const STRENGTH = [0x0102, 0x0202, 0x0104, 0x0101, 0x0201, 0x0103];

function lp(buf, what) {
  const out = [];
  for (let o = 0; o < buf.length;) {
    if (o + 4 > buf.length) fail("sig_format", `Truncated ${what}.`);
    const n = buf.readUInt32LE(o);
    if (o + 4 + n > buf.length) fail("sig_format", `Truncated ${what}.`);
    out.push(buf.subarray(o + 4, o + 4 + n));
    o += 4 + n;
  }
  return out;
}
const one = (buf, o, what) => {
  if (o + 4 > buf.length) fail("sig_format", `Truncated ${what}.`);
  const n = buf.readUInt32LE(o);
  if (o + 4 + n > buf.length) fail("sig_format", `Truncated ${what}.`);
  return [buf.subarray(o + 4, o + 4 + n), o + 4 + n];
};

export function findSigningBlock(apk, eocd) {
  const cd = eocd.cdOffset;
  if (cd < 32 || apk.subarray(cd - 16, cd).toString("latin1") !== BLOCK_MAGIC) {
    fail("unsigned", "No APK Signature Scheme v2/v3 block (v1-only or unsigned APK).");
  }
  const size = apk.readBigUInt64LE(cd - 24);
  if (size < 24n || size > BigInt(cd - 8)) fail("sig_format", "Bad signing block size.");
  const start = cd - Number(size) - 8;
  if (apk.readBigUInt64LE(start) !== size) fail("sig_format", "Signing block sizes disagree.");
  const pairs = new Map();
  const body = apk.subarray(start + 8, cd - 24);
  for (let o = 0; o < body.length;) {
    if (o + 12 > body.length) fail("sig_format", "Truncated signing block pair.");
    const len = Number(body.readBigUInt64LE(o));
    if (len < 4 || o + 8 + len > body.length) fail("sig_format", "Bad signing block pair.");
    const id = body.readUInt32LE(o + 8);
    if (pairs.has(id)) fail("sig_format", "Duplicate signing block entry.");
    pairs.set(id, body.subarray(o + 12, o + 8 + len));
    o += 8 + len;
  }
  return { start, pairs };
}

/** Chunked content digest over the three signed sections, as Android computes it. */
export function contentDigest(apk, eocd, blockStart, algo) {
  const eocdCopy = Buffer.from(apk.subarray(eocd.eocdOffset));
  eocdCopy.writeUInt32LE(blockStart, 16);
  const sections = [apk.subarray(0, blockStart), apk.subarray(eocd.cdOffset, eocd.eocdOffset), eocdCopy];
  const CHUNK = 1024 * 1024;
  const chunkDigests = [];
  for (const s of sections) {
    for (let o = 0; o < s.length; o += CHUNK) {
      const piece = s.subarray(o, Math.min(s.length, o + CHUNK));
      const head = Buffer.alloc(5);
      head[0] = 0xa5;
      head.writeUInt32LE(piece.length, 1);
      chunkDigests.push(createHash(algo).update(head).update(piece).digest());
    }
  }
  const top = Buffer.alloc(5);
  top[0] = 0x5a;
  top.writeUInt32LE(chunkDigests.length, 1);
  const h = createHash(algo).update(top);
  for (const d of chunkDigests) h.update(d);
  return h.digest();
}

function verifySignature(kind, hash, spki, data, sig) {
  const key = createPublicKey({ key: spki, format: "der", type: "spki" });
  if (kind === "rsa-pss") {
    return cryptoVerify(
      hash,
      data,
      { key, padding: 6 /* RSA_PKCS1_PSS_PADDING */, saltLength: hash === "sha256" ? 32 : 64 },
      sig,
    );
  }
  if (kind === "rsa-pkcs1") return cryptoVerify(hash, data, { key, padding: 1 }, sig);
  return cryptoVerify(hash, data, key, sig);
}

/**
 * Verifies the strongest present scheme (v3 over v2) end to end and returns the single signer's certificate.
 * Multiple signers, unknown-only algorithms, a signature that does not verify, a content digest that does not match,
 * or a certificate whose key is not the signing key all fail.
 */
export function verifyApkSignature(apk, eocd) {
  const { start, pairs } = findSigningBlock(apk, eocd);
  const schemeId = [0xf05368c0, 0x7109871a].find((id) => pairs.has(id));
  if (!schemeId) fail("unsigned", "No v2 or v3 signature in the signing block.");
  const scheme = SCHEME_IDS[schemeId];
  const [signersSeq] = one(pairs.get(schemeId), 0, "signers");
  const signers = lp(signersSeq, "signers");
  if (signers.length !== 1) fail("multiple_signers", `Expected exactly one signer, found ${signers.length}.`);
  const signer = signers[0];
  let o = 0;
  let signedData, signaturesSeq, publicKey;
  [signedData, o] = one(signer, o, "signed data");
  if (scheme === "v3") o += 8; // minSdk, maxSdk
  [signaturesSeq, o] = one(signer, o, "signatures");
  [publicKey, o] = one(signer, o, "public key");

  const signatures = lp(signaturesSeq, "signatures").map((s) => ({
    algo: s.readUInt32LE(0),
    sig: one(s, 4, "signature")[0],
  }));
  const supported = signatures.filter((s) => ALGOS[s.algo]);
  if (!supported.length) fail("sig_algorithm", "No supported signature algorithm.");
  const best = STRENGTH.map((a) => supported.find((s) => s.algo === a)).find(Boolean);
  const [contentAlgo, hash, kind] = ALGOS[best.algo];
  let ok = false;
  try {
    ok = verifySignature(kind, hash, publicKey, signedData, best.sig);
  } catch {
    ok = false;
  }
  if (!ok) fail("bad_signature", "The APK signature does not verify with the signer's public key.");

  let p = 0;
  let digestsSeq, certsSeq;
  [digestsSeq, p] = one(signedData, p, "digests");
  [certsSeq, p] = one(signedData, p, "certificates");
  const digests = lp(digestsSeq, "digests").map((d) => ({
    algo: d.readUInt32LE(0),
    digest: one(d, 4, "digest")[0],
  }));
  const sigAlgos = signatures
    .map((s) => s.algo)
    .sort()
    .join(",");
  const digAlgos = digests
    .map((d) => d.algo)
    .sort()
    .join(",");
  if (sigAlgos !== digAlgos) fail("sig_format", "Signature and digest algorithm lists differ.");
  const expected = digests.find((d) => d.algo === best.algo).digest;
  const actual = contentDigest(apk, eocd, start, contentAlgo);
  if (!actual.equals(expected))
    fail("content_digest", "APK contents were changed after signing (content digest mismatch).");

  const certs = lp(certsSeq, "certificates");
  if (!certs.length) fail("sig_format", "No signer certificate.");
  const cert = new X509Certificate(certs[0]);
  const certKey = cert.publicKey.export({ type: "spki", format: "der" });
  if (!Buffer.from(certKey).equals(publicKey))
    fail("cert_key_mismatch", "The signer certificate's key is not the signing key.");
  return {
    scheme,
    algorithm: best.algo,
    certSha256: createHash("sha256").update(certs[0]).digest("hex"),
    certSubject: cert.subject,
  };
}

/** Everything the release check needs from one APK file. */
export function inspectApk(apk) {
  const eocd = readEocd(apk);
  const entries = readEntries(apk, eocd);
  const manifestEntry = entries.get("AndroidManifest.xml");
  if (!manifestEntry) fail("manifest_missing", "AndroidManifest.xml is missing.");
  const manifest = parseManifest(readEntry(apk, manifestEntry));
  const signature = verifyApkSignature(apk, eocd);
  return { sha256: createHash("sha256").update(apk).digest("hex"), size: apk.length, manifest, signature };
}
