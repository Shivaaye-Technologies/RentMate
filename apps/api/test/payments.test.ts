import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import type { TokenVerifier } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import { RazorpayClient, RazorpayError, type RazorpayApi } from "../src/payments/razorpay.js";
import type { PaymentDeps } from "../src/payments/routes.js";
import {
  PaymentStoreError,
  type CreatedOrder,
  type MemberPaymentStore,
  type PaymentEvent,
  type ProviderView,
  type SystemPaymentStore,
} from "../src/payments/store.js";
import { MemoryProfileStore } from "../src/store.js";

const config = loadConfig({ NODE_ENV: "test" });
const verifier: TokenVerifier = async (t) => (t === "token-alice" ? { id: "alice" } : null);
const HOOK = "razorpay_webhook_secret_0123456789";

/** Mirrors the database: prices come from the server, one order per request key, events once. */
class Db implements SystemPaymentStore {
  orders = new Map<string, CreatedOrder & { user: string; provider: string | null; key: string }>();
  events = new Map<string, string>();
  member(user: string): MemberPaymentStore {
    return {
      createOrder: async (pkg: string, key: string) => {
        for (const o of this.orders.values()) if (o.key === `${user}:${key}`) return o;
        if (pkg === "closed") throw new PaymentStoreError("Token purchases are not available yet.", "P0001");
        const o = { orderId: `o-${this.orders.size + 1}`, totalPaise: 11682, currency: "INR", tokens: 100 };
        this.orders.set(o.orderId, { ...o, user, provider: null, key: `${user}:${key}` });
        return o;
      },
    };
  }
  async orderForProvider(orderId: string, userId: string): Promise<ProviderView | null> {
    const o = this.orders.get(orderId);
    return o && o.user === userId
      ? { totalPaise: o.totalPaise, currency: o.currency, status: "created", providerOrderId: o.provider }
      : null;
  }
  async attachProviderOrder(orderId: string, providerOrderId: string) {
    this.orders.get(orderId)!.provider = providerOrderId;
  }
  async recordEvent(e: PaymentEvent) {
    if (this.events.has(e.eventId)) return "duplicate";
    this.events.set(e.eventId, e.type);
    return e.type === "payment.captured" ? "credited" : "recorded";
  }
}

class FakeRazorpay implements RazorpayApi {
  calls: { amountPaise: number; currency: string; receipt: string }[] = [];
  async createOrder(o: { amountPaise: number; currency: string; receipt: string }) {
    this.calls.push(o);
    return { id: `order_TEST${this.calls.length}` };
  }
}

function setup() {
  const db = new Db();
  const rzp = new FakeRazorpay();
  const deps: PaymentDeps = {
    razorpay: rzp,
    keyId: "rzp_test_ABC123",
    webhookSecret: HOOK,
    system: db,
    memberStoreFor: (req) => (req.user ? db.member(req.user.id) : null),
  };
  const app = createApp({
    config,
    verifyToken: verifier,
    storeFor: () => new MemoryProfileStore(),
    payments: deps,
  });
  return { db, rzp, app };
}

describe("payment configuration", () => {
  it("refuses Razorpay live keys", () => {
    expect(() => loadConfig({ NODE_ENV: "test", RAZORPAY_KEY_ID: "rzp_live_ABC123" })).toThrow(/TEST key/);
    expect(() => new RazorpayClient("rzp_live_ABC123", "secret_secret_secret")).toThrow(RazorpayError);
    expect(loadConfig({ NODE_ENV: "test", RAZORPAY_KEY_ID: "rzp_test_ABC123" }).RAZORPAY_KEY_ID).toBe(
      "rzp_test_ABC123",
    );
  });

  it("never prints the key secret", () => {
    const c = loadConfig({ NODE_ENV: "test", RAZORPAY_KEY_SECRET: "very_secret_value_123" });
    expect(JSON.stringify(c)).not.toContain("very_secret_value_123");
  });
});

describe("POST /api/v1/payments/orders", () => {
  it("needs sign-in and answers 503 when payments are not configured", async () => {
    const { app } = setup();
    expect((await request(app).post("/api/v1/payments/orders").send({})).status).toBe(401);
    const off = createApp({ config, verifyToken: verifier, storeFor: () => new MemoryProfileStore() });
    const res = await request(off)
      .post("/api/v1/payments/orders")
      .set("authorization", "Bearer token-alice")
      .send({ package: "starter", request_key: "req-key-0001" });
    expect(res.status).toBe(503);
  });

  it("ignores any amount from the browser and uses the database's price", async () => {
    const { app, rzp } = setup();
    const res = await request(app)
      .post("/api/v1/payments/orders")
      .set("authorization", "Bearer token-alice")
      .send({ package: "starter", request_key: "req-key-0001", amount: 1 });
    expect(res.status).toBe(400); // unknown fields are refused outright
    const ok = await request(app)
      .post("/api/v1/payments/orders")
      .set("authorization", "Bearer token-alice")
      .send({ package: "starter", request_key: "req-key-0001" });
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ amount_paise: 11682, currency: "INR", key_id: "rzp_test_ABC123" });
    expect(rzp.calls).toEqual([{ amountPaise: 11682, currency: "INR", receipt: ok.body.order_id }]);
    expect(JSON.stringify(ok.body)).not.toMatch(/secret/i);
  });

  it("a retried request returns the same Razorpay order without creating another", async () => {
    const { app, rzp } = setup();
    const send = () =>
      request(app)
        .post("/api/v1/payments/orders")
        .set("authorization", "Bearer token-alice")
        .send({ package: "starter", request_key: "req-key-0002" });
    const a = await send();
    const b = await send();
    expect(a.body.razorpay_order_id).toBe(b.body.razorpay_order_id);
    expect(rzp.calls).toHaveLength(1);
  });

  it("passes the database's refusal through as a 409", async () => {
    const { app } = setup();
    const res = await request(app)
      .post("/api/v1/payments/orders")
      .set("authorization", "Bearer token-alice")
      .send({ package: "closed", request_key: "req-key-0003" });
    expect(res.status).toBe(409);
    expect(res.body.error).toBe("Token purchases are not available yet.");
  });
});

const event = (over: Record<string, unknown> = {}) =>
  JSON.stringify({
    event: "payment.captured",
    payload: {
      payment: {
        entity: { id: "pay_TEST0001", order_id: "order_TEST1", amount: 11682, currency: "INR", email: "x@y" },
      },
    },
    ...over,
  });
const sign = (body: string) => createHmac("sha256", HOOK).update(body).digest("hex");

describe("POST /api/v1/payments/razorpay/webhook", () => {
  it("refuses unsigned and tampered events, crediting nothing", async () => {
    const { app, db } = setup();
    const body = event();
    const post = (b: string, sig?: string) => {
      const r = request(app)
        .post("/api/v1/payments/razorpay/webhook")
        .set("content-type", "application/json");
      return (sig ? r.set("x-razorpay-signature", sig) : r).send(b);
    };
    expect((await post(body)).status).toBe(401);
    expect((await post(body.replace("11682", "1"), sign(body))).status).toBe(401);
    expect(db.events.size).toBe(0);
  });

  it("records a signed capture once, keyed by Razorpay's event id", async () => {
    const { app, db } = setup();
    const body = event();
    const post = () =>
      request(app)
        .post("/api/v1/payments/razorpay/webhook")
        .set("content-type", "application/json")
        .set("x-razorpay-signature", sign(body))
        .set("x-razorpay-event-id", "evt_ABCDEFGH0001")
        .send(body);
    expect((await post()).body).toEqual({ ok: true, outcome: "credited" });
    expect((await post()).body).toEqual({ ok: true, outcome: "duplicate" });
    expect([...db.events.keys()]).toEqual(["evt_ABCDEFGH0001"]);
  });

  it("reads refunds by payment id and amount", async () => {
    const { app, db } = setup();
    const body = JSON.stringify({
      event: "refund.processed",
      payload: { refund: { entity: { payment_id: "pay_TEST0001", amount: 11682, currency: "INR" } } },
    });
    const res = await request(app)
      .post("/api/v1/payments/razorpay/webhook")
      .set("content-type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(200);
    expect([...db.events.keys()]).toEqual(["refund.processed:pay_TEST0001"]);
  });

  it("refuses malformed payment ids", async () => {
    const { app } = setup();
    const body = event({
      payload: { payment: { entity: { id: "'; drop", order_id: null, amount: 1, currency: "INR" } } },
    });
    const res = await request(app)
      .post("/api/v1/payments/razorpay/webhook")
      .set("content-type", "application/json")
      .set("x-razorpay-signature", sign(body))
      .send(body);
    expect(res.status).toBe(400);
  });

  it("treats two partial refunds of one payment as two events when the event id header is missing", async () => {
    const { app, db } = setup();
    const refund = (id: string) =>
      JSON.stringify({
        event: "refund.processed",
        payload: { refund: { entity: { id, payment_id: "pay_TEST0009", amount: 2500, currency: "INR" } } },
      });
    for (const id of ["rfnd_PART0001", "rfnd_PART0002"]) {
      const body = refund(id);
      const res = await request(app)
        .post("/api/v1/payments/razorpay/webhook")
        .set("content-type", "application/json")
        .set("x-razorpay-signature", sign(body))
        .send(body);
      expect(res.body.outcome).not.toBe("duplicate");
    }
    expect([...db.events.keys()]).toEqual([
      "refund.processed:rfnd_PART0001",
      "refund.processed:rfnd_PART0002",
    ]);
  });
});
