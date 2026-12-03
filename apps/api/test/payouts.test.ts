import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import { signPayload } from "../src/signedWebhook.js";
import type { ClaimedPayout, PayoutEvent, PayoutStore } from "../src/payouts/store.js";
import {
  processPayouts,
  SandboxPayoutProvider,
  sandboxRef,
  type PayoutProvider,
} from "../src/payouts/worker.js";
import { MemoryProfileStore } from "../src/store.js";

const config = loadConfig({ NODE_ENV: "test" });
const SECRET = "payout_adapter_secret_0123456789abcdefgh";
const NOW = 1_800_000_000;

/**
 * Mirrors the database contract: claims are exclusive, events are stored once, an unknown outcome is retried and
 * then goes to review with the earnings still reserved, and only a confirmed rejection releases them.
 */
class FakeStore implements PayoutStore {
  due: ClaimedPayout[] = [];
  submitted = new Map<string, string>();
  events = new Map<string, string>();
  retries = new Map<string, number>();
  released = new Set<string>();
  review = new Set<string>();
  maxAttempts = 3;
  async claim(limit: number) {
    const out = this.due.splice(0, limit);
    return out;
  }
  async markSubmitted(id: string, ref: string) {
    const prev = this.submitted.get(id);
    if (prev && prev !== ref) throw new Error("different reference");
    this.submitted.set(id, ref);
  }
  async markRetry(id: string) {
    const n = (this.retries.get(id) ?? 0) + 1;
    this.retries.set(id, n);
    if (n >= this.maxAttempts) {
      this.review.add(id);
      return "needs_review";
    }
    return "retry";
  }
  async markRejected(id: string) {
    this.released.add(id);
    return "failed";
  }
  lastKey: string | null = null;
  async recordEvent(e: PayoutEvent) {
    this.lastKey = e.payoutKey ?? null;
    if (this.events.has(e.eventId)) return "duplicate";
    const outcome = e.kind === "beneficiary" ? `beneficiary_${e.status}` : e.status;
    this.events.set(e.eventId, outcome);
    return outcome;
  }
}

const payout = (id: string, beneficiaryRef = "ben_1"): ClaimedPayout => ({
  id,
  amountPaise: 100000,
  beneficiaryRef,
  idempotencyKey: `payout:${id}`,
  attempt: 1,
});

describe("sandbox payout provider", () => {
  it("returns the same reference for the same payout, so a resubmission never pays twice", async () => {
    const p = new SandboxPayoutProvider();
    const a = await p.submit({ idempotencyKey: "payout:1", amountPaise: 1, beneficiaryRef: "ben" });
    const b = await p.submit({ idempotencyKey: "payout:1", amountPaise: 1, beneficiaryRef: "ben" });
    const c = await p.submit({ idempotencyKey: "payout:2", amountPaise: 1, beneficiaryRef: "ben" });
    expect(a.outcome === "accepted" && b.outcome === "accepted" && c.outcome === "accepted").toBe(true);
    if (a.outcome !== "accepted" || b.outcome !== "accepted" || c.outcome !== "accepted") return;
    expect(a.ref).toBe(b.ref);
    expect(a.ref).not.toBe(c.ref);
    expect(a.settled).toBe("paid");
  });

  it("lets testers exercise failures and outages", async () => {
    const p = new SandboxPayoutProvider();
    expect(await p.submit({ idempotencyKey: "k", amountPaise: 1, beneficiaryRef: "fail_x" })).toMatchObject({
      outcome: "accepted",
      settled: "failed",
    });
    expect(await p.submit({ idempotencyKey: "k", amountPaise: 1, beneficiaryRef: "reject_x" })).toMatchObject(
      {
        outcome: "rejected",
      },
    );
    await expect(
      p.submit({ idempotencyKey: "k", amountPaise: 1, beneficiaryRef: "down_x" }),
    ).rejects.toThrow();
    await expect(p.submit({ idempotencyKey: "k", amountPaise: 1, beneficiaryRef: "lost_x" })).rejects.toThrow(
      /after the payout was accepted/,
    );
  });
});

describe("payout worker", () => {
  it("submits each claimed payout and records the sandbox result once", async () => {
    const store = new FakeStore();
    store.due = [payout("a"), payout("b", "fail_b")];
    const run = await processPayouts(store, new SandboxPayoutProvider());
    expect(run).toEqual({ claimed: 2, submitted: 2, paid: 1, failed: 1, retried: 0, review: 0 });
    expect(store.submitted.size).toBe(2);
    expect([...store.events.values()].sort()).toEqual(["failed", "paid"]);
  });

  it("never releases the earnings on an unknown outcome: retries, then review", async () => {
    const store = new FakeStore();
    store.due = [payout("c", "down_c")];
    const run1 = await processPayouts(store, new SandboxPayoutProvider());
    expect(run1).toMatchObject({ claimed: 1, submitted: 0, retried: 1 });
    store.due = [payout("c", "down_c")];
    await processPayouts(store, new SandboxPayoutProvider());
    store.due = [payout("c", "down_c")];
    const run3 = await processPayouts(store, new SandboxPayoutProvider());
    expect(run3).toMatchObject({ review: 1, retried: 0, failed: 0 });
    expect(store.review.has("c")).toBe(true);
    expect(store.released.has("c")).toBe(false);
  });

  it("a timeout after the provider accepted is an unknown outcome, and its delayed success settles it", async () => {
    const store = new FakeStore();
    store.maxAttempts = 1;
    store.due = [payout("e", "lost_e")];
    const run = await processPayouts(store, new SandboxPayoutProvider());
    expect(run).toMatchObject({ review: 1, failed: 0, submitted: 0 });
    expect(store.released.has("e")).toBe(false);
    // The provider's signed webhook later reports the payout it accepted, naming our payout key.
    const a = app(store);
    const late = JSON.stringify({
      event_id: "evt-late-0001",
      kind: "payout",
      reference: sandboxRef("payout:e"),
      status: "paid",
      payout_key: "payout:4f6c2d1e-8a9b-4c3d-9e8f-0a1b2c3d4e5f",
    });
    const res = await post(a, late, signPayload(SECRET, late, NOW));
    expect(res.body).toEqual({ ok: true, outcome: "paid" });
    expect(store.lastKey).toBe("payout:4f6c2d1e-8a9b-4c3d-9e8f-0a1b2c3d4e5f");
    expect((await post(a, late, signPayload(SECRET, late, NOW))).body.outcome).toBe("duplicate");
  });

  it("only a confirmed provider rejection releases the earnings", async () => {
    const store = new FakeStore();
    store.due = [payout("f", "reject_f")];
    const run = await processPayouts(store, new SandboxPayoutProvider());
    expect(run).toMatchObject({ failed: 1, submitted: 0, retried: 0, review: 0 });
    expect(store.released.has("f")).toBe(true);
  });

  it("re-processing the same payout (a lost lease) reuses the provider reference", async () => {
    const store = new FakeStore();
    const seen: string[] = [];
    const provider: PayoutProvider = {
      name: "sandbox",
      async submit(p) {
        seen.push(p.idempotencyKey);
        return new SandboxPayoutProvider().submit(p);
      },
    };
    store.due = [payout("d")];
    await processPayouts(store, provider);
    store.due = [payout("d")];
    await processPayouts(store, provider);
    expect(seen).toEqual(["payout:d", "payout:d"]);
    expect(store.events.size).toBe(1); // the second "paid" event has the same id and is a duplicate
  });
});

function app(store: PayoutStore | null) {
  return createApp({
    config,
    verifyToken: null,
    storeFor: () => new MemoryProfileStore(),
    payoutWebhook: store ? { webhookSecret: SECRET, store, now: () => NOW } : null,
  });
}
const post = (a: ReturnType<typeof app>, body: string, sig?: string) => {
  const req = request(a).post("/api/v1/payouts/webhook").set("content-type", "application/json");
  return (sig === undefined ? req : req.set("x-rentmate-signature", sig)).send(body);
};

describe("POST /api/v1/payouts/webhook", () => {
  const paid = JSON.stringify({
    event_id: "evt-paid-0001",
    kind: "payout",
    reference: "po_1",
    status: "paid",
  });

  it("answers 503 when payouts are not configured", async () => {
    expect((await post(app(null), paid, signPayload(SECRET, paid, NOW))).status).toBe(503);
  });

  it("refuses unsigned, stale and tampered events", async () => {
    const store = new FakeStore();
    const a = app(store);
    expect((await post(a, paid)).status).toBe(401);
    expect((await post(a, paid, signPayload(SECRET, paid, NOW - 3600))).status).toBe(401);
    const forged = paid.replace("po_1", "po_2");
    expect((await post(a, forged, signPayload(SECRET, paid, NOW))).status).toBe(401);
    expect(store.events.size).toBe(0);
  });

  it("records a payout result once and reports duplicates", async () => {
    const store = new FakeStore();
    const a = app(store);
    const first = await post(a, paid, signPayload(SECRET, paid, NOW));
    expect(first.body).toEqual({ ok: true, outcome: "paid" });
    const again = await post(a, paid, signPayload(SECRET, paid, NOW));
    expect(again.body).toEqual({ ok: true, outcome: "duplicate" });
  });

  it("records a verified beneficiary with only the last 4 digits, and refuses full account numbers", async () => {
    const store = new FakeStore();
    const a = app(store);
    const ben = JSON.stringify({
      event_id: "evt-ben-0001",
      kind: "beneficiary",
      reference: "ben_cm_1",
      status: "verified",
      creator_id: "4f6c2d1e-8a9b-4c3d-9e8f-0a1b2c3d4e5f",
      account_last4: "4321",
    });
    expect((await post(a, ben, signPayload(SECRET, ben, NOW))).body.outcome).toBe("beneficiary_verified");
    const full = ben.replace('"4321"', '"123456789012"');
    expect((await post(a, full, signPayload(SECRET, full, NOW))).status).toBe(400);
    const extra = ben.replace('"status"', '"account_number":"123456789012","status"');
    expect((await post(a, extra, signPayload(SECRET, extra, NOW))).status).toBe(400);
  });
});
