import request from "supertest";
import { describe, expect, it, vi } from "vitest";
import { createApp } from "../src/app.js";
import type { TokenVerifier } from "../src/auth.js";
import { loadConfig } from "../src/config.js";
import {
  createMonitor,
  monitoringFromEnv,
  noopMonitor,
  redactEvent,
  safeRoute,
  scrubText,
  type MonitorEvent,
  type MonitorTransport,
} from "../src/monitoring.js";
import { MemoryProfileStore } from "../src/store.js";

function capture() {
  const events: MonitorEvent[] = [];
  const transport: MonitorTransport = { send: async (e) => void events.push(e) };
  return { events, transport };
}

const SENSITIVE = [
  "hunter2-password",
  "482913", // an OTP
  "4111 1111 1111 1111", // a card number
  "ana.sharma@example.com",
  "+91 98765 43210",
  "eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJlc2ln",
  "rzp_test_SECRETSECRETSECRET1234",
  "1234 5678 9012", // Aadhaar-like
  "ABCDE1234F", // PAN-like inside a key below
];

describe("redaction", () => {
  it("removes passwords, OTPs, payment secrets, identity documents and personal data at any depth", () => {
    const { events, transport } = capture();
    const m = createMonitor({
      transport,
      service: "api",
      environment: "test",
      secrets: ["rzp_test_SECRETSECRETSECRET1234"],
    });
    m.captureException(
      new Error(
        "login failed for ana.sharma@example.com with code 482913 card 4111 1111 1111 1111 key rzp_test_SECRETSECRETSECRET1234",
      ),
      {
        tags: { route: "payments", otp: "482913" },
        extra: {
          password: "hunter2-password",
          nested: {
            phone: "+91 98765 43210",
            pan: "ABCDE1234F",
            deeper: { selfie_url: "https://x/y.jpg", ok: 3 },
          },
          authorization: "Bearer eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJlc2ln",
          note: "aadhaar 1234 5678 9012 and jwt eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ1In0.c2lnbmF0dXJlc2ln",
          id_document: { number: "X1234567" },
          count: 2,
        },
        userId: "ana.sharma@example.com",
      },
    );
    expect(events).toHaveLength(1);
    const text = JSON.stringify(events[0]);
    for (const s of SENSITIVE) expect(text).not.toContain(s);
    expect(text).not.toContain("X1234567");
    expect(text).not.toContain("y.jpg");
    expect(events[0]!.extra.count).toBe(2);
    expect((events[0]!.extra.nested as Record<string, unknown>).phone).toBe("[redacted]");
    expect(events[0]!.tags.otp).toBe("[redacted]");
    expect(events[0]!.userId).toBeUndefined(); // only a pseudonymous uuid is ever kept
  });

  it("keeps a pseudonymous user id and only a route template, never the query string or ids in the path", () => {
    const e = redactEvent({
      service: "api",
      environment: "test",
      level: "error",
      timestamp: "2026-12-18T00:00:00.000Z",
      tags: {},
      extra: {},
      userId: "6f1c2a3b-0000-4000-8000-000000000001",
      request: {
        method: "post",
        route: "/api/v1/calls/6f1c2a3b-0000-4000-8000-000000000009/join?token=abc&phone=98765",
      },
    });
    expect(e.userId).toBe("6f1c2a3b-0000-4000-8000-000000000001");
    expect(e.request).toEqual({ method: "POST", route: "/api/v1/calls/:param/join" });
  });

  it("caps sizes and depth", () => {
    const deep: Record<string, unknown> = {};
    let cur = deep;
    for (let i = 0; i < 10; i++) cur = (cur.next = {}) as Record<string, unknown>;
    const e = redactEvent({
      service: "api",
      environment: "test",
      level: "error",
      timestamp: "t",
      error: { name: "Error", message: "m".repeat(2000), stack: "s".repeat(10000) },
      tags: {},
      extra: { deep, long: "x".repeat(1000) },
    });
    expect(e.error!.message.length).toBeLessThanOrEqual(500);
    expect(e.error!.stack!.length).toBeLessThanOrEqual(4000);
    expect(String(e.extra.long).length).toBeLessThanOrEqual(300);
    expect(JSON.stringify(e.extra.deep)).toContain("[truncated]");
  });

  it("removes the formats reviewers found: queries, fragments, key=value secrets, glued codes, PAN, IFSC, UPI, payment ids, URL credentials", () => {
    const text = scrubText(
      [
        "GET https://x.example/search?q=near+ana+home&code=abc123XYZ&token=shortTok9",
        "https://app.example/cb#access_token=abc&refresh_token=Xb3kLmN9pQrS",
        "otp482913 code_482913 OTP:482913 password=hunter2 pin: 4321 cvv 123",
        "PAN ABCDE1234F IFSC SBIN0001234 upi ana.sharma@okhdfc ana%40example.com",
        "pay_N1a2b3c4d5 order_Q9w8e7r6t5 rzp_test_ABCdef123456",
        "postgres://app:s3cretpw@db.example:5432/rentmate",
      ].join(" | "),
    );
    for (const leak of [
      "near+ana",
      "abc123XYZ",
      "shortTok9",
      "Xb3kLmN9pQrS",
      "482913",
      "hunter2",
      "4321",
      "ABCDE1234F",
      "SBIN0001234",
      "okhdfc",
      "ana%40example",
      "N1a2b3c4d5",
      "Q9w8e7r6t5",
      "ABCdef123456",
      "s3cretpw",
    ])
      expect(text).not.toContain(leak);
  });

  it("scrubs long numbers and keys that are themselves personal data; keeps paths readable", () => {
    const e = redactEvent({
      service: "api",
      environment: "t",
      level: "error",
      timestamp: "t",
      error: {
        name: "Error",
        message: "x",
        stack: "at handler (/app/apps/api/dist/payments/razorpay/webhook.js:1234:17)",
      },
      tags: { "ana@example.com": "x" },
      extra: {
        contact: 9876543210,
        count: 42,
        big: 9876543210,
        pan_number: "x",
        panNo: "y",
        full_name: "Ana",
        "ana@example.com": 1,
      },
    });
    const text = JSON.stringify(e);
    expect(text).not.toContain("9876543210");
    expect(text).not.toContain("ana@example.com");
    expect(e.extra.count).toBe(42);
    expect(e.extra.big).toBe("[number]");
    for (const k of ["pan_number", "panNo", "full_name"]) expect(e.extra[k]).toBe("[redacted]");
    expect(e.error!.stack).toContain("/app/apps/api/dist/payments/razorpay/webhook.js");
  });

  it("scrubs secrets inside JSON text, Basic credentials, coordinates and binary values (third review)", () => {
    const json = scrubText(
      `upstream said {"token":"abc123def","password":"hunter2!","authorization":"Basic dXNlcjpwYXNz"}`,
    );
    expect(json).not.toMatch(/abc123def|hunter2|dXNlcjpwYXNz/);
    expect(scrubText("Authorization: Basic dXNlcjpwYXNz")).not.toContain("dXNlcjpwYXNz");
    expect(scrubText("met at 12.971, 77.594 today")).toBe("met at [coords] today");
    for (const t of [
      `{ password: 'a b' }`,
      `{\\"token\\":\\"x1y2z3\\"}`,
      `"secret":"a,b;c"`,
      "basic dXNlcjpwYXNzd29yZA==",
    ])
      expect(scrubText(t), t).not.toMatch(/a b|x1y2z3|a,b;c|dXNlcjpwYXNz/);
    const { events, transport } = capture();
    const m = createMonitor({ transport, service: "api", environment: "test" });
    m.captureException(new Error("x"), {
      extra: { body: Buffer.from("secret"), view: new Uint8Array([1, 2]) },
    });
    expect(events[0]!.extra).toEqual({ body: "[binary]", view: "[binary]" });
  });

  it("scrubs free text", () => {
    expect(scrubText("otp 123456 for a@b.co, Bearer abc")).toBe(
      "otp [digits] for [email], Bearer [redacted]",
    );
  });
});

describe("safe failure", () => {
  it("is off, and sends nothing, when MONITORING_INGEST_URL is not set", () => {
    const fetchFn = vi.fn();
    const m = monitoringFromEnv({}, "api", fetchFn as unknown as typeof fetch);
    expect(m).toBe(noopMonitor);
    m.captureException(new Error("x"));
    expect(fetchFn).not.toHaveBeenCalled();
  });

  it("refuses a non-https or malformed ingest URL (stays off)", () => {
    expect(monitoringFromEnv({ MONITORING_INGEST_URL: "http://collector.example" }, "api")).toBe(noopMonitor);
    expect(monitoringFromEnv({ MONITORING_INGEST_URL: "not a url" }, "api")).toBe(noopMonitor);
  });

  it("sends redacted JSON with the bearer token, and never puts the token or other env secrets in the body", async () => {
    const bodies: string[] = [];
    const headers: Headers[] = [];
    const fetchFn = (async (_url: string, init: RequestInit) => {
      bodies.push(String(init.body));
      headers.push(new Headers(init.headers));
      return new Response(null, { status: 202 });
    }) as unknown as typeof fetch;
    const m = monitoringFromEnv(
      {
        MONITORING_INGEST_URL: "https://collector.example/ingest",
        MONITORING_INGEST_TOKEN: "ingest-token-0123456789",
        BOOKING_JOBS_DB_SECRET: "booking-secret-0123456789abcdef",
        NODE_ENV: "production",
      },
      "api",
      fetchFn,
    );
    m.captureException(new Error("failed with booking-secret-0123456789abcdef and ingest-token-0123456789"));
    await m.flush(1000);
    expect(bodies).toHaveLength(1);
    expect(bodies[0]).not.toContain("booking-secret-0123456789abcdef");
    expect(bodies[0]).not.toContain("ingest-token-0123456789");
    expect(headers[0]!.get("authorization")).toBe("Bearer ingest-token-0123456789");
    expect(JSON.parse(bodies[0]!).environment).toBe("production");
  });

  it("swallows transport errors and timeouts; capture never throws", async () => {
    const m = createMonitor({
      transport: { send: async () => Promise.reject(new Error("collector down")) },
      service: "api",
      environment: "test",
    });
    expect(() => m.captureException(new Error("x"))).not.toThrow();
    expect(() => m.captureMessage("hello", "warning")).not.toThrow();
    await expect(m.flush(100)).resolves.toBeUndefined();
    const slow = createMonitor({
      transport: { send: () => new Promise(() => undefined) },
      service: "api",
      environment: "t",
    });
    slow.captureException("thrown string");
    const t = Date.now();
    await slow.flush(50);
    expect(Date.now() - t).toBeLessThan(1000);
  });

  it("honours the sample rate", () => {
    const { events, transport } = capture();
    const m = createMonitor({ transport, service: "api", environment: "t", sampleRate: 0 });
    m.captureException(new Error("x"));
    expect(events).toHaveLength(0);
  });
});

describe("the API reports unhandled errors", () => {
  const config = loadConfig({ NODE_ENV: "test" });
  const verifier: TokenVerifier = async (t) =>
    t === "member-token" ? { id: "6f1c2a3b-0000-4000-8000-000000000001" } : null;
  const failingStore = () => {
    const s = new MemoryProfileStore();
    s.getProfile = async () => {
      throw new Error("db exploded for ana.sharma@example.com");
    };
    return s;
  };

  it("captures a 500 with the route template and user id, without body, query or personal data", async () => {
    const { events, transport } = capture();
    const monitor = createMonitor({ transport, service: "api", environment: "test" });
    const app = createApp({ config, verifyToken: verifier, storeFor: failingStore, monitor });
    const res = await request(app)
      .get("/api/v1/matches?phone=9876543210")
      .set("Authorization", "Bearer member-token");
    expect(res.status).toBe(500);
    expect(res.body).toEqual({ error: "Internal server error" });
    expect(events).toHaveLength(1);
    expect(events[0]!.request).toEqual({ method: "GET", route: "/api/v1/matches" });
    expect(events[0]!.userId).toBe("6f1c2a3b-0000-4000-8000-000000000001");
    const text = JSON.stringify(events[0]);
    expect(text).not.toContain("ana.sharma@example.com");
    expect(text).not.toContain("9876543210");
    expect(text).not.toContain("member-token");
  });

  it("answers malformed or oversized JSON with 400/413 and never reports it (its message quotes the body)", async () => {
    const { events, transport } = capture();
    const monitor = createMonitor({ transport, service: "api", environment: "test" });
    const app = createApp({ config, verifyToken: verifier, storeFor: failingStore, monitor });
    const bad = await request(app)
      .post("/api/v1/profile")
      .set("content-type", "application/json")
      .send("password=hunter2");
    expect(bad.status).toBe(400);
    expect(JSON.stringify(bad.body)).not.toContain("hunter2");
    const big = await request(app)
      .post("/api/v1/profile")
      .set("content-type", "application/json")
      .send(JSON.stringify({ x: "a".repeat(200_000) }));
    expect(big.status).toBe(413);
    expect(events).toHaveLength(0);
  });

  it("a 4xx error from route code is still reported (only body-parser errors are quiet)", async () => {
    const { events, transport } = capture();
    const monitor = createMonitor({ transport, service: "api", environment: "test" });
    const store = () => {
      const s = new MemoryProfileStore();
      s.getProfile = async () => {
        throw Object.assign(new Error("forbidden by store"), { status: 403 });
      };
      return s;
    };
    const app = createApp({ config, verifyToken: verifier, storeFor: store, monitor });
    const res = await request(app).get("/api/v1/matches").set("Authorization", "Bearer member-token");
    expect(res.status).toBe(500);
    expect(events).toHaveLength(1);
  });

  it("reports an unknown path segment as :param, never user text", async () => {
    const { events, transport } = capture();
    const monitor = createMonitor({ transport, service: "api", environment: "test" });
    const app = createApp({ config, verifyToken: verifier, storeFor: failingStore, monitor });
    await request(app).get("/api/v1/matches").set("Authorization", "Bearer member-token");
    expect(
      safeRoute("/api/v1/places/search/near-ana-home", [], new Set(["api", "v1", "places", "search"])),
    ).toBe("/api/v1/places/search/:param");
    expect(events[0]!.request!.route).toBe("/api/v1/matches");
  });

  it("works unchanged without a monitor", async () => {
    const app = createApp({ config, verifyToken: verifier, storeFor: failingStore });
    const res = await request(app).get("/api/v1/matches").set("Authorization", "Bearer member-token");
    expect(res.status).toBe(500);
  });
});
