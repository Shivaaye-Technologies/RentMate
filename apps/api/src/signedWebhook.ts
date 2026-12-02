import { createHmac, timingSafeEqual } from "node:crypto";

/**
 * Signed webhooks from RentMate's vendor adapters (identity verification, payouts). The sender signs
 * `${timestamp}.${rawBody}` with HMAC-SHA256 and sends `X-RentMate-Signature: t=<unix seconds>,v1=<hex>`.
 * Signatures older or newer than the tolerance are refused, so a captured request cannot be replayed later; the
 * database also stores each event id once, so a replay inside the window changes nothing.
 */
export const SIGNATURE_HEADER = "x-rentmate-signature";
export const DEFAULT_TOLERANCE_SECONDS = 300;

export function signPayload(secret: string, rawBody: Buffer | string, timestamp: number): string {
  const body = Buffer.isBuffer(rawBody) ? rawBody : Buffer.from(rawBody, "utf8");
  const mac = createHmac("sha256", secret).update(`${timestamp}.`).update(body).digest("hex");
  return `t=${timestamp},v1=${mac}`;
}

export type SignatureResult =
  { ok: true } | { ok: false; reason: "missing" | "malformed" | "stale" | "mismatch" };

/** Constant-time check of one signature header. `now` is in seconds (injectable for tests). */
export function verifySignature(
  secret: string,
  rawBody: Buffer,
  header: string | undefined,
  now: number = Math.floor(Date.now() / 1000),
  toleranceSeconds = DEFAULT_TOLERANCE_SECONDS,
): SignatureResult {
  if (!header) return { ok: false, reason: "missing" };
  const parts = new Map<string, string>();
  for (const piece of header.split(",")) {
    const i = piece.indexOf("=");
    if (i > 0) parts.set(piece.slice(0, i).trim(), piece.slice(i + 1).trim());
  }
  const t = parts.get("t");
  const v1 = parts.get("v1");
  if (!t || !/^\d{1,12}$/.test(t) || !v1 || !/^[0-9a-f]{64}$/.test(v1))
    return { ok: false, reason: "malformed" };
  const ts = Number(t);
  if (Math.abs(now - ts) > toleranceSeconds) return { ok: false, reason: "stale" };
  const expected = Buffer.from(signPayload(secret, rawBody, ts).slice(`t=${ts},v1=`.length), "hex");
  const given = Buffer.from(v1, "hex");
  return expected.length === given.length && timingSafeEqual(expected, given)
    ? { ok: true }
    : { ok: false, reason: "mismatch" };
}

/** Constant-time comparison of a hex HMAC-SHA256 of the raw body (the form Razorpay uses, without a timestamp). */
export function verifyBodyHmac(secret: string, rawBody: Buffer, hexSignature: string | undefined): boolean {
  if (!hexSignature || !/^[0-9a-f]{64}$/i.test(hexSignature)) return false;
  const expected = createHmac("sha256", secret).update(rawBody).digest();
  const given = Buffer.from(hexSignature.toLowerCase(), "hex");
  return expected.length === given.length && timingSafeEqual(expected, given);
}
