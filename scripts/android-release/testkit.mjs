// Test-only builder for signed APK fixtures: binary AndroidManifest.xml, ZIP layout and an APK Signature Scheme v2/v3
// block, signed with throwaway keys that openssl creates in a temp directory at test time (nothing is committed).
import { execFileSync } from "node:child_process";
import { createHash, createPrivateKey, sign as cryptoSign, X509Certificate } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { crc32, deflateRawSync } from "node:zlib";

export function hasOpenssl() {
  try {
    execFileSync("openssl", ["version"], { stdio: "ignore" });
    return true;
  } catch {
    return false;
  }
}

/** A throwaway signer: { key, certDer, certSha256, spki }. kind "rsa" or "ec". */
export function makeSigner(kind = "rsa", cn = "RentMate Test") {
  const dir = mkdtempSync(join(tmpdir(), "apk-signer-"));
  try {
    const args =
      kind === "ec"
        ? ["req", "-x509", "-newkey", "ec", "-pkeyopt", "ec_paramgen_curve:P-256"]
        : ["req", "-x509", "-newkey", "rsa:2048"];
    execFileSync(
      "openssl",
      [
        ...args,
        "-nodes",
        "-keyout",
        join(dir, "k.pem"),
        "-out",
        join(dir, "c.pem"),
        "-subj",
        `/CN=${cn}`,
        "-days",
        "2",
      ],
      { stdio: "ignore" },
    );
    const cert = new X509Certificate(readFileSync(join(dir, "c.pem")));
    const key = createPrivateKey(readFileSync(join(dir, "k.pem")));
    return {
      kind,
      key,
      certDer: cert.raw,
      certSha256: createHash("sha256").update(cert.raw).digest("hex"),
      spki: cert.publicKey.export({ type: "spki", format: "der" }),
    };
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---------------------------------------------------------------- binary XML

function u16(n) {
  const b = Buffer.alloc(2);
  b.writeUInt16LE(n);
  return b;
}
function u32(n) {
  const b = Buffer.alloc(4);
  b.writeUInt32LE(n >>> 0);
  return b;
}
function u64(n) {
  const b = Buffer.alloc(8);
  b.writeBigUInt64LE(BigInt(n));
  return b;
}

export function buildManifestXml({ packageName, versionCode, versionName }) {
  const ANDROID = "http://schemas.android.com/apk/res/android";
  const strings = [
    "versionCode",
    "versionName",
    "package",
    "manifest",
    ANDROID,
    "android",
    packageName,
    versionName,
  ];
  const idx = (s) => strings.indexOf(s);
  const encoded = strings.map((s) => Buffer.concat([u16(s.length), Buffer.from(s, "utf16le"), u16(0)]));
  const offsets = [];
  let pos = 0;
  for (const e of encoded) {
    offsets.push(pos);
    pos += e.length;
  }
  let data = Buffer.concat(encoded);
  if (data.length % 4) data = Buffer.concat([data, Buffer.alloc(4 - (data.length % 4))]);
  const spHeader = 28;
  const stringsStart = spHeader + strings.length * 4;
  const spSize = stringsStart + data.length;
  const stringPool = Buffer.concat([
    u16(0x0001),
    u16(spHeader),
    u32(spSize),
    u32(strings.length),
    u32(0),
    u32(0),
    u32(stringsStart),
    u32(0),
    ...offsets.map(u32),
    data,
  ]);
  const resMap = Buffer.concat([u16(0x0180), u16(8), u32(16), u32(0x0101021b), u32(0x0101021c)]);
  const startNs = Buffer.concat([
    u16(0x0100),
    u16(16),
    u32(24),
    u32(1),
    u32(0xffffffff),
    u32(idx("android")),
    u32(idx(ANDROID)),
  ]);
  const attr = (ns, name, raw, type, value) =>
    Buffer.concat([u32(ns), u32(name), u32(raw), u16(8), Buffer.from([0, type]), u32(value)]);
  const attrs = [
    attr(idx(ANDROID), idx("versionCode"), 0xffffffff, 0x10, versionCode),
    attr(idx(ANDROID), idx("versionName"), idx(versionName), 0x03, idx(versionName)),
    attr(0xffffffff, idx("package"), idx(packageName), 0x03, idx(packageName)),
  ];
  const ext = Buffer.concat([
    u32(0xffffffff),
    u32(idx("manifest")),
    u16(20),
    u16(20),
    u16(attrs.length),
    u16(0),
    u16(0),
    u16(0),
  ]);
  const startEl = Buffer.concat([
    u16(0x0102),
    u16(16),
    u32(16 + ext.length + attrs.length * 20),
    u32(1),
    u32(0xffffffff),
    ext,
    ...attrs,
  ]);
  const endEl = Buffer.concat([
    u16(0x0103),
    u16(16),
    u32(24),
    u32(1),
    u32(0xffffffff),
    u32(0xffffffff),
    u32(idx("manifest")),
  ]);
  const body = Buffer.concat([stringPool, resMap, startNs, startEl, endEl]);
  return Buffer.concat([u16(0x0003), u16(8), u32(8 + body.length), body]);
}

// ---------------------------------------------------------------- ZIP

export function buildZip(files) {
  const locals = [];
  const central = [];
  let offset = 0;
  for (const f of files) {
    const name = Buffer.from(f.name, "utf8");
    const comp = f.deflate ? deflateRawSync(f.data) : f.data;
    const method = f.deflate ? 8 : 0;
    const crc = crc32(f.data);
    const local = Buffer.concat([
      u32(0x04034b50),
      u16(20),
      u16(0),
      u16(method),
      u16(0),
      u16(0x21),
      u32(crc),
      u32(comp.length),
      u32(f.data.length),
      u16(name.length),
      u16(0),
      name,
      comp,
    ]);
    central.push(
      Buffer.concat([
        u32(0x02014b50),
        u16(20),
        u16(20),
        u16(0),
        u16(method),
        u16(0),
        u16(0x21),
        u32(crc),
        u32(comp.length),
        u32(f.data.length),
        u16(name.length),
        u16(0),
        u16(0),
        u16(0),
        u16(0),
        u32(0),
        u32(offset),
        name,
      ]),
    );
    locals.push(local);
    offset += local.length;
  }
  const body = Buffer.concat(locals);
  const cd = Buffer.concat(central);
  const eocd = Buffer.concat([
    u32(0x06054b50),
    u16(0),
    u16(0),
    u16(files.length),
    u16(files.length),
    u32(cd.length),
    u32(body.length),
    u16(0),
  ]);
  return { body, cd, eocd };
}

// ---------------------------------------------------------------- signing block

const lpb = (b) => Buffer.concat([u32(b.length), b]);

function chunkedDigest(sections, algo) {
  const CHUNK = 1024 * 1024;
  const ds = [];
  for (const s of sections) {
    for (let o = 0; o < s.length; o += CHUNK) {
      const piece = s.subarray(o, Math.min(s.length, o + CHUNK));
      ds.push(
        createHash(algo)
          .update(Buffer.from([0xa5]))
          .update(u32(piece.length))
          .update(piece)
          .digest(),
      );
    }
  }
  const h = createHash(algo)
    .update(Buffer.from([0x5a]))
    .update(u32(ds.length));
  for (const d of ds) h.update(d);
  return h.digest();
}

/**
 * Signs a ZIP. options: scheme "v2"|"v3"; signers: [{ signer, certOf?, publicKeyOf? }] (certOf/publicKeyOf let a test
 * put another signer's certificate or key into the block); corruptSignature flips a signature byte.
 */
export function signZip({ body, cd, eocd }, { scheme = "v2", signers, corruptSignature = false } = {}) {
  const algoFor = (s) => (s.kind === "ec" ? 0x0201 : 0x0103);
  const digest = chunkedDigest([body, cd, eocd], "sha256");
  const signerBlobs = signers.map(({ signer, certOf, publicKeyOf }) => {
    const algo = algoFor(signer);
    const certDer = (certOf ?? signer).certDer;
    const digests = lpb(lpb(Buffer.concat([u32(algo), lpb(digest)])));
    const certs = lpb(lpb(certDer));
    const tail =
      scheme === "v3"
        ? Buffer.concat([u32(24), u32(0x7fffffff), lpb(Buffer.alloc(0))])
        : lpb(Buffer.alloc(0));
    const signedData = Buffer.concat([digests, certs, tail]);
    const sig = cryptoSign(
      "sha256",
      signedData,
      algo === 0x0103 ? { key: signer.key, padding: 1 } : signer.key,
    );
    if (corruptSignature) sig[10] ^= 0xff;
    const signatures = lpb(lpb(Buffer.concat([u32(algo), lpb(sig)])));
    const sdk = scheme === "v3" ? Buffer.concat([u32(24), u32(0x7fffffff)]) : Buffer.alloc(0);
    return lpb(Buffer.concat([lpb(signedData), sdk, signatures, lpb((publicKeyOf ?? signer).spki)]));
  });
  const value = lpb(Buffer.concat(signerBlobs));
  const id = scheme === "v3" ? 0xf05368c0 : 0x7109871a;
  const pairs = Buffer.concat([u64(4 + value.length), u32(id), value]);
  const size = pairs.length + 8 + 16;
  const block = Buffer.concat([u64(size), pairs, u64(size), Buffer.from("APK Sig Block 42", "latin1")]);
  const newEocd = Buffer.from(eocd);
  newEocd.writeUInt32LE(body.length + block.length, 16);
  return Buffer.concat([body, block, cd, newEocd]);
}

export function buildApk({
  packageName = "com.shivaayetechnologies.rentmate",
  versionCode = 5,
  versionName = "1.0.0",
  signers,
  scheme = "v2",
  corruptSignature = false,
  extraFiles = [],
  unsigned = false,
}) {
  const zip = buildZip([
    {
      name: "AndroidManifest.xml",
      data: buildManifestXml({ packageName, versionCode, versionName }),
      deflate: true,
    },
    { name: "classes.dex", data: Buffer.from("dex\n035\0fake classes for a test fixture") },
    ...extraFiles,
  ]);
  if (unsigned) return Buffer.concat([zip.body, zip.cd, zip.eocd]);
  return signZip(zip, { scheme, signers, corruptSignature });
}
