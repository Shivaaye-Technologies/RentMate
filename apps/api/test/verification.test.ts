import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { signPayload, verifyBodyHmac, verifySignature } from "../src/signedWebhook.js";
import {
  VerificationStoreError,
  type VerificationResult,
  type VerificationStore,
} from "../src/verification/store.js";
import { MemoryProfileStore } from "../src/store.js";

const config = loadConfig({ NODE_ENV: "test" });
const SECRET = "verification_adapter_secret_0123456789abcdef";
const NOW = 1_800_000_000;
const USER = "4f6c2d1e-8a9b-4c3d-9e8f-0a1b2c3d4e5f";

/** Mirrors the database contract: each event id once, decisions in order, a minor's ID stored as failed. */
class FakeStore implements VerificationStore {
  seen = new Set<string>();
  calls: VerificationResult[] = [];
  failWith: Error | null = null;
  latest = "";
  async record(v: VerificationResult) {
    if (this.failWith) throw this.failWith;
    this.calls.push(v);
    if (this.seen.has(v.eventId)) return "duplicate";
    this.seen.add(v.eventId);
    if (v.decidedAt <= this.latest) return "stale";
    this.latest = v.decidedAt;
    return v.kind === "government_id" && v.status === "verified" && v.adult !== true ? "failed" : v.status;
  }
}

function app(store: VerificationStore | null) {
  return createApp({
    config,
    verifyToken: null,
    storeFor: () => new MemoryProfileStore(),
    verification: store ? { webhookSecret: SECRET, store, now: () => NOW } : null,
  });
}

const event = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event_id: "evt-selfie-0001",
    user_id: USER,
    kind: "selfie",
    status: "verified",
    provider: "vendor_x",
    reference: "sess-123",
    decided_at: "2027-01-15T08:00:00Z",
    ...over,
  });

const post = (a: ReturnType<typeof app>, body: string, sig?: string) => {
  const req = request(a).post("/api/v1/verification/webhook").set("content-type", "application/json");
  return (sig === undefined ? req : req.set("x-rentmate-signature", sig)).send(body);
};

describe("signed webhook signatures", () => {
  const body = Buffer.from('{"a":1}');
  it("accepts a fresh signature and refuses tampering, staleness and malformed headers", () => {
    const sig = signPayload(SECRET, body, NOW);
    expect(verifySignature(SECRET, body, sig, NOW)).toEqual({ ok: true });
    expect(verifySignature(SECRET, Buffer.from('{"a":2}'), sig, NOW)).toEqual({
      ok: false,
      reason: "mismatch",
    });
    expect(verifySignature("another_secret_0123456789abcdefghij", body, sig, NOW).ok).toBe(false);
    expect(verifySignature(SECRET, body, sig, NOW + 301)).toEqual({ ok: false, reason: "stale" });
    expect(verifySignature(SECRET, body, sig, NOW - 301)).toEqual({ ok: false, reason: "stale" });
    expect(verifySignature(SECRET, body, undefined, NOW)).toEqual({ ok: false, reason: "missing" });
    expect(verifySignature(SECRET, body, "t=abc,v1=zz", NOW)).toEqual({ ok: false, reason: "malformed" });
    // The timestamp is part of what is signed: moving it breaks the signature.
    const moved = sig.replace(`t=${NOW}`, `t=${NOW + 10}`);
    expect(verifySignature(SECRET, body, moved, NOW)).toEqual({ ok: false, reason: "mismatch" });
  });

  it("checks a raw-body HMAC in constant time", () => {
    const mac = createHmac("sha256", SECRET).update(body).digest("hex");
    expect(verifyBodyHmac(SECRET, body, mac)).toBe(true);
    expect(verifyBodyHmac(SECRET, body, mac.toUpperCase())).toBe(true);
    expect(verifyBodyHmac(SECRET, Buffer.from("x"), mac)).toBe(false);
    expect(verifyBodyHmac(SECRET, body, undefined)).toBe(false);
    expect(verifyBodyHmac(SECRET, body, "abc")).toBe(false);
  });
});

describe("POST /api/v1/verification/webhook", () => {
  it("answers 503 when verification is not configured", async () => {
    const res = await post(app(null), event(), signPayload(SECRET, event(), NOW));
    expect(res.status).toBe(503);
  });

  it("refuses unsigned, stale and tampered requests without storing anything", async () => {
    const store = new FakeStore();
    const a = app(store);
    expect((await post(a, event())).status).toBe(401);
    expect((await post(a, event(), signPayload(SECRET, event(), NOW - 600))).status).toBe(401);
    expect((await post(a, event({ status: "failed" }), signPayload(SECRET, event(), NOW))).status).toBe(401);
    expect(store.calls).toHaveLength(0);
  });

  it("refuses unknown fields such as images or full ID numbers, and identity details on selfies", async () => {
    const store = new FakeStore();
    const a = app(store);
    const withImage = event({ image_base64: "AAAA" });
    expect((await post(a, withImage, signPayload(SECRET, withImage, NOW))).status).toBe(400);
    const selfieGender = event({ gender: "female" });
    expect((await post(a, selfieGender, signPayload(SECRET, selfieGender, NOW))).status).toBe(400);
    const notJson = "nope";
    expect((await post(a, notJson, signPayload(SECRET, notJson, NOW))).status).toBe(400);
    expect(store.calls).toHaveLength(0);
  });

  it("records a signed result once; a replay is reported as a duplicate", async () => {
    const store = new FakeStore();
    const a = app(store);
    const body = event();
    const first = await post(a, body, signPayload(SECRET, body, NOW));
    expect(first.status).toBe(200);
    expect(first.body).toEqual({ ok: true, duplicate: false, applied: true, status: "verified" });
    const again = await post(a, body, signPayload(SECRET, body, NOW));
    expect(again.body).toEqual({ ok: true, duplicate: true, applied: false, status: "duplicate" });
    expect(store.calls[0]).toMatchObject({
      eventId: "evt-selfie-0001",
      userId: USER,
      adult: null,
      gender: null,
    });
  });

  it("passes ID facts through, and the database decides that a non-adult ID fails", async () => {
    const store = new FakeStore();
    const a = app(store);
    const body = event({
      event_id: "evt-gid-0001",
      kind: "government_id",
      adult: false,
      gender: "male",
      id_last4: "ab12",
    });
    const res = await post(a, body, signPayload(SECRET, body, NOW));
    expect(res.body.status).toBe("failed");
    expect(store.calls[0]).toMatchObject({
      kind: "government_id",
      adult: false,
      gender: "male",
      idLast4: "ab12",
    });
  });

  it("answers 500 when the database fails, so the adapter retries", async () => {
    const store = new FakeStore();
    store.failWith = new Error("db down");
    const body = event();
    const res = await post(app(store), body, signPayload(SECRET, body, NOW));
    expect(res.status).toBe(500);
    expect(JSON.stringify(res.body)).not.toContain("db down");
  });

  it("requires the vendor's decision time, and an older decision changes nothing", async () => {
    const store = new FakeStore();
    const a = app(store);
    const noTime = JSON.stringify({ ...JSON.parse(event()), decided_at: undefined });
    expect((await post(a, noTime, signPayload(SECRET, noTime, NOW))).status).toBe(400);
    const newer = event({
      event_id: "evt-revoked-0001",
      status: "revoked",
      decided_at: "2027-01-15T09:00:00Z",
    });
    expect((await post(a, newer, signPayload(SECRET, newer, NOW))).body.applied).toBe(true);
    // A delayed older "verified" (new event id): answered 200 so the adapter stops retrying, but not applied.
    const late = event({ event_id: "evt-late-0001", status: "verified", decided_at: "2027-01-15T08:30:00Z" });
    const res = await post(a, late, signPayload(SECRET, late, NOW));
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ok: true, duplicate: false, applied: false, status: "stale" });
  });

  it("answers 400 (not a retried 500) when the database refuses the event as invalid", async () => {
    const store = new FakeStore();
    store.failWith = new VerificationStoreError("The vendor decision time is in the future", "22023");
    const body = event();
    expect((await post(app(store), body, signPayload(SECRET, body, NOW))).status).toBe(400);
  });
});
