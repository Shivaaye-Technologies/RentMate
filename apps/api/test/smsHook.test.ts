import { createHmac } from "node:crypto";
import request from "supertest";
import { describe, expect, it } from "vitest";
import { createApp } from "../src/app.js";
import { loadConfig } from "../src/config.js";
import {
  hookPhone,
  verifyStandardWebhook,
  type SmsGate,
  type SmsHookDeps,
  type SmsSender,
  type SmsVerdict,
} from "../src/sms/hook.js";
import { MemoryProfileStore } from "../src/store.js";

const KEY = Buffer.from("rentmate-test-hook-key-0123456789").toString("base64");
const SECRET = `v1,whsec_${KEY}`;
const NOW = 1_766_000_000; // seconds
const USER = "6f1c2a3b-0000-4000-8000-000000000001";

function sign(body: string, id = "msg_1", ts = NOW, key = KEY) {
  const sig = createHmac("sha256", Buffer.from(key, "base64")).update(`${id}.${ts}.${body}`).digest("base64");
  return { "webhook-id": id, "webhook-timestamp": String(ts), "webhook-signature": `v1,${sig}` };
}

/** A genuine phone-change delivery: Supabase Auth sends the code to sms.phone, which is the pending user.new_phone. */
function payload(over: Record<string, unknown> = {}, otp = "482913", sms: Record<string, unknown> = {}) {
  const user = { id: USER, phone: "", new_phone: "919876543210", ...over };
  return JSON.stringify({ user, sms: { otp, phone: user.new_phone, ...sms } });
}

function setup(opts: { verdict?: SmsVerdict; sender?: SmsSender | null; gateThrows?: boolean } = {}) {
  const sent: { to: string; text: string }[] = [];
  const admitted: [string, string | null, string][] = [];
  const logs: string[] = [];
  const gate: SmsGate = {
    async admit(id, user, phone) {
      admitted.push([id, user, phone]);
      if (opts.gateThrows) throw new Error("db down");
      return opts.verdict ?? "send";
    },
  };
  const sender: SmsSender | null =
    opts.sender === undefined ? { name: "test", send: async (m) => void sent.push(m) } : opts.sender;
  const smsHook: SmsHookDeps = {
    secret: SECRET,
    gate,
    sender,
    now: () => NOW * 1000,
    log: (m) => logs.push(m),
  };
  const app = createApp({
    config: loadConfig({ NODE_ENV: "test" }),
    verifyToken: null,
    storeFor: () => new MemoryProfileStore(),
    smsHook,
  });
  const post = (body: string, headers = sign(body)) =>
    request(app)
      .post("/api/v1/hooks/send-sms")
      .set("content-type", "application/json")
      .set(headers)
      .send(body);
  return { app, post, sent, admitted, logs };
}

describe("Standard Webhooks signature", () => {
  it("matches the published Standard Webhooks test vector", () => {
    const ok = verifyStandardWebhook(
      "whsec_MfKQ9r8GKYqrTwjUPD8ILPZIo2LaLaSw",
      {
        id: "msg_p5jXN8AQM9LWM0D4loKWxJek",
        timestamp: "1614265330",
        signature: "v1,g0hM9SsE+OTPJTGt/tmIKtSyZlE3uFJELVlNIOLJ1OE=",
      },
      Buffer.from('{"test": 2432232314}'),
      1614265330,
    );
    expect(ok).toBe(true);
  });
  it("refuses a tampered body, a wrong key, a stale or future timestamp and missing headers", () => {
    const body = payload();
    const h = sign(body);
    const v = (b: string, hh: Record<string, string>, now = NOW) =>
      verifyStandardWebhook(
        SECRET,
        { id: hh["webhook-id"], timestamp: hh["webhook-timestamp"], signature: hh["webhook-signature"] },
        Buffer.from(b),
        now,
      );
    expect(v(body, h)).toBe(true);
    expect(v(body.replace("482913", "000000"), h)).toBe(false);
    expect(
      v(body, sign(body, "msg_1", NOW, Buffer.from("another-key-0123456789abcdef").toString("base64"))),
    ).toBe(false);
    expect(v(body, h, NOW + 301)).toBe(false);
    expect(v(body, h, NOW - 301)).toBe(false);
    expect(v(body, { ...h, "webhook-signature": "" })).toBe(false);
    expect(v(body, { ...h, "webhook-id": "msg_2" })).toBe(false); // the id is signed too
  });
  it("accepts any one valid signature in a rotation list", () => {
    const body = payload();
    const h = sign(body);
    expect(
      verifyStandardWebhook(
        SECRET,
        {
          id: h["webhook-id"],
          timestamp: h["webhook-timestamp"],
          signature: `v1,AAAA ${h["webhook-signature"]}`,
        },
        Buffer.from(body),
        NOW,
      ),
    ).toBe(true);
  });
});

describe("POST /api/v1/hooks/send-sms", () => {
  it("sends the code to the new number with the template, once the limits admit it", async () => {
    const s = setup();
    const res = await s.post(payload());
    expect(res.status).toBe(200);
    expect(res.body).toEqual({});
    expect(s.admitted).toEqual([["msg_1", USER, "+919876543210"]]);
    expect(s.sent).toEqual([
      {
        to: "+919876543210",
        text: "482913 is your RentMate verification code. It expires in 5 minutes. Do not share it.",
      },
    ]);
  });

  it("refuses an unsigned or tampered request before anything else", async () => {
    const s = setup();
    const body = payload();
    const res = await s.post(body, { ...sign(body), "webhook-signature": "v1,AAAA" });
    expect(res.status).toBe(401);
    expect(res.body.error.http_code).toBe(401);
    expect(s.admitted).toEqual([]);
    expect(s.sent).toEqual([]);
  });

  it("a replayed or retried delivery is answered without a second SMS", async () => {
    const s = setup({ verdict: "duplicate" });
    const res = await s.post(payload());
    expect(res.status).toBe(200);
    expect(s.sent).toEqual([]);
  });

  it("refuses numbers outside India and rate-limited requests, without asking Supabase to retry", async () => {
    const a = setup({ verdict: "not_allowed" });
    const r1 = await a.post(payload({ new_phone: "14155550100" }));
    expect(r1.status).toBe(200);
    expect(r1.body.error.http_code).toBe(400);
    expect(r1.body.error.message).toMatch(/Indian mobile numbers/);
    for (const verdict of ["user_limit", "phone_limit", "global_limit"] as const) {
      const b = setup({ verdict });
      const r = await b.post(payload());
      expect(r.status).toBe(200);
      expect(r.body.error.http_code).toBe(429);
      expect(r.headers["retry-after"]).toBeUndefined();
      expect(r.body.error.message).toMatch(/Too many codes/);
      expect(b.sent).toEqual([]);
    }
  });

  it("with no SMS provider (this build) every code is refused with a clear message", async () => {
    const s = setup({ sender: null });
    const res = await s.post(payload());
    expect(res.status).toBe(200);
    expect(res.body.error.http_code).toBe(503);
    expect(res.headers["retry-after"]).toBeUndefined();
    expect(res.body.error.message).toMatch(/isn't switched on/);
    expect(s.admitted).toEqual([]); // no quota is spent while nothing can be sent
  });

  it("a provider or limits failure refuses the code and never logs the code or the number", async () => {
    const failing: SmsSender = {
      name: "test",
      send: async () => {
        throw new Error("provider said 482913 to +919876543210 failed");
      },
    };
    const a = setup({ sender: failing });
    expect((await a.post(payload())).body.error.http_code).toBe(503);
    const b = setup({ gateThrows: true });
    expect((await b.post(payload())).body.error.http_code).toBe(503);
    expect(b.sent).toEqual([]);
    for (const line of [...a.logs, ...b.logs]) {
      expect(line).not.toContain("482913");
      expect(line).not.toContain("9876543210");
    }
  });

  it("refuses malformed payloads (no code, odd code, no number) with http_code 400", async () => {
    const s = setup();
    for (const body of [
      JSON.stringify({ user: { id: USER, phone: "919876543210" } }),
      payload({}, "12ab56"),
      JSON.stringify({ user: { id: USER }, sms: { otp: "482913" } }),
      "not json",
    ]) {
      const res = await s.post(body);
      expect(res.status).toBe(200);
      expect(res.body.error.http_code).toBe(400);
    }
    expect(s.sent).toEqual([]);
  });

  it("sends only phone-change codes: no pending new number means no SMS (phone sign-in is refused)", async () => {
    const s = setup();
    const res = await s.post(
      JSON.stringify({ user: { id: USER, phone: "919876543211" }, sms: { otp: "111222" } }),
    );
    expect(res.body.error.message).toMatch(/only sent to confirm a new phone number/);
    expect(s.admitted).toEqual([]);
    expect(s.sent).toEqual([]);
  });

  describe("M1: codes go only to the exact pending phone-change number", () => {
    const refusedEverywhere = (s: ReturnType<typeof setup>, res: request.Response) => {
      expect(res.status).toBe(200);
      expect(res.body.error.http_code).toBe(400);
      expect(res.body.error.message).toMatch(/only sent to confirm a new phone number/);
      expect(s.admitted).toEqual([]); // no limits spent
      expect(s.sent).toEqual([]); // nothing sent anywhere
    };

    it("sends to sms.phone when it exactly matches the pending number (with or without sms_type phone_change)", async () => {
      const s = setup();
      expect((await s.post(payload({}, "482913", { phone: "+919876543210" }))).body).toEqual({});
      const body = payload({}, "482913", { sms_type: "phone_change" });
      expect((await s.post(body, sign(body, "msg_2"))).body).toEqual({});
      expect(s.sent.map((m) => m.to)).toEqual(["+919876543210", "+919876543210"]);
    });

    it("wrong destination: sms.phone differs from the pending number", async () => {
      const s = setup();
      refusedEverywhere(s, await s.post(payload({}, "482913", { phone: "919000000001" })));
    });

    it("formatted or decorated numbers are not an exact match and are refused", async () => {
      for (const phone of ["+91 98765 43210", "tel:+91-98765-43210;ext=x", "919876543210 "]) {
        const s = setup();
        refusedEverywhere(s, await s.post(payload({}, "482913", { phone })));
      }
    });

    it("missing destination: no sms.phone means no SMS, even with a pending number", async () => {
      const s = setup();
      refusedEverywhere(s, await s.post(payload({}, "482913", { phone: undefined })));
    });

    it("wrong event type: any sms_type other than phone_change is refused, even to the pending number", async () => {
      for (const t of [
        "sms",
        "signup",
        "confirmation",
        "reauthentication",
        "mfa",
        "recovery",
        "PHONE_CHANGE",
        7,
      ]) {
        const s = setup();
        refusedEverywhere(s, await s.post(payload({}, "482913", { sms_type: t })));
      }
    });

    it("mismatched pending number: a sign-in or confirmation code to the account's own number is refused", async () => {
      // Sign-in / reauthentication for a member with a pending change: Auth sends to the confirmed number.
      const s = setup();
      refusedEverywhere(
        s,
        await s.post(
          payload({ phone: "919876543211", new_phone: "919876543210" }, "482913", { phone: "919876543211" }),
        ),
      );
      // No pending change at all.
      const t = setup();
      refusedEverywhere(
        t,
        await t.post(payload({ phone: "919876543211", new_phone: "" }, "482913", { phone: "919876543211" })),
      );
      // A "change" to the number already confirmed.
      const u = setup();
      refusedEverywhere(u, await u.post(payload({ phone: "919876543210" })));
    });

    it("replay: a re-signed copy redirected to another number is refused; a replay of a valid delivery sends nothing new", async () => {
      // An attacker cannot alter the destination of a captured delivery: the signature covers the body.
      const s = setup();
      const good = payload();
      const forged = payload({ new_phone: "919000000001" }, "482913", { phone: "919000000001" });
      const r = await s.post(forged, sign(good));
      expect(r.status).toBe(401);
      expect(s.admitted).toEqual([]);
      // The same valid delivery twice: the limits gate answers duplicate the second time and nothing is sent again.
      const d = setup({ verdict: "duplicate" });
      const res = await d.post(good);
      expect(res.body).toEqual({});
      expect(d.admitted).toEqual([["msg_1", USER, "+919876543210"]]);
      expect(d.sent).toEqual([]);
    });
  });

  describe("final patch: malformed payloads and account ids", () => {
    const expectRefused = (s: ReturnType<typeof setup>, res: request.Response, code = 400) => {
      expect(res.status).toBe(200);
      expect(res.body.error.http_code).toBe(code);
      expect(JSON.stringify(res.body)).not.toMatch(/whsec|482913|9876543210/); // no secret, code or number echoed
      expect(s.admitted).toEqual([]); // the limits were never consulted
      expect(s.sent).toEqual([]);
    };
    /** Fails the test if anything escapes to the process (in production that would end the API). */
    const watchProcess = () => {
      const escaped: unknown[] = [];
      const onRejection = (r: unknown) => escaped.push(r);
      process.on("unhandledRejection", onRejection);
      process.on("uncaughtException", onRejection);
      return {
        escaped,
        stop: () => {
          process.off("unhandledRejection", onRejection);
          process.off("uncaughtException", onRejection);
        },
      };
    };

    it("signed null body is refused safely", async () => {
      const s = setup();
      const w = watchProcess();
      const res = await s.post("null");
      w.stop();
      expectRefused(s, res);
      expect(res.body.error.message).toBe("Invalid hook payload.");
      expect(w.escaped).toEqual([]);
    });

    it("missing body (signed empty body, and no body at all) is refused", async () => {
      const s = setup();
      expectRefused(s, await s.post(""));
      const t = setup();
      const res = await request(t.app).post("/api/v1/hooks/send-sms").set(sign(""));
      expectRefused(t, res);
    });

    it("malformed JSON and signed bodies of the wrong shape are refused", async () => {
      for (const body of [
        "{",
        '{"user":',
        "not json",
        "[]",
        '[{"user":{},"sms":{}}]',
        "42",
        '"text"',
        "true",
        "{}",
        JSON.stringify({ user: null, sms: { otp: "482913", phone: "919876543210" } }),
        JSON.stringify({ user: { id: USER, new_phone: "919876543210" }, sms: null }),
        JSON.stringify({ user: "x", sms: "y" }),
        JSON.stringify({ user: [USER], sms: [] }),
      ]) {
        const s = setup();
        expectRefused(s, await s.post(body));
      }
    });

    it("missing user id is refused before the limits", async () => {
      const s = setup();
      expectRefused(s, await s.post(payload({ id: undefined })));
    });

    it("invalid user ids are refused before the limits (rate-limit bypass attempts)", async () => {
      for (const id of [
        null,
        "",
        "not-a-uuid",
        "6f1c2a3b-0000-4000-8000-00000000000", // 35 characters
        "6f1c2a3b-0000-4000-8000-0000000000011", // 37 characters
        "------------------------------------", // 36 dashes (passed the old check)
        "6f1c2a3b00004000800000000000000001xx",
        "6f1c2a3b-0000-4000-8000-00000000000g",
        " 6f1c2a3b-0000-4000-8000-000000000001",
        "6f1c2a3b-0000-4000-8000-000000000001\n",
        "6f1c2a3b-0000-4000-8000-000000000001' or '1'='1",
        "{6f1c2a3b-0000-4000-8000-000000000001}",
        42,
        [USER],
        { id: USER },
        true,
      ]) {
        const s = setup();
        expectRefused(s, await s.post(payload({ id })));
      }
    });

    it("a valid UUID reaches the limits with that exact id (never null), upper case included", async () => {
      const s = setup();
      expect((await s.post(payload())).body).toEqual({});
      const upper = USER.toUpperCase();
      const body = payload({ id: upper });
      expect((await s.post(body, sign(body, "msg_2"))).body).toEqual({});
      expect(s.admitted.map(([, user]) => user)).toEqual([USER, upper]);
      expect(s.admitted.every(([, user]) => typeof user === "string" && user.length === 36)).toBe(true);
      expect(s.sent).toHaveLength(2);
    });

    it("per-account limits always apply: a limited account cannot get a code by sending a malformed id", async () => {
      // The account is at its limit: a valid request is refused by the limits...
      const s = setup({ verdict: "user_limit" });
      const limited = await s.post(payload());
      expect(limited.body.error.http_code).toBe(429);
      expect(s.admitted).toEqual([["msg_1", USER, "+919876543210"]]);
      // ...and dropping or mangling the id does not get round them: those requests never reach the limits as
      // "no account"; they are refused outright and nothing is sent.
      for (const [i, id] of [undefined, "", "------------------------------------", 7].entries()) {
        const body = payload({ id });
        const res = await s.post(body, sign(body, `msg_bypass_${i}`));
        expect(res.body.error.http_code).toBe(400);
      }
      expect(s.admitted).toHaveLength(1);
      expect(s.admitted.some(([, user]) => user === null)).toBe(false);
      expect(s.sent).toEqual([]);
    });

    it("per-number and platform limits still apply to valid requests", async () => {
      for (const verdict of ["phone_limit", "global_limit"] as const) {
        const s = setup({ verdict });
        const res = await s.post(payload());
        expect(res.body.error.http_code).toBe(429);
        expect(s.admitted).toEqual([["msg_1", USER, "+919876543210"]]);
        expect(s.sent).toEqual([]);
      }
    });

    it("the API stays up after invalid requests and an unexpected internal error", async () => {
      const w = watchProcess();
      const s = setup();
      for (const body of ["null", "", "{", "[]", payload({ id: "bad" }), payload({ id: null })]) {
        const res = await s.post(body);
        expect(res.status).toBe(200);
      }
      // An unexpected throw inside the handler (a provider whose failure handling itself throws) is answered with a
      // generic refusal instead of escaping to the process.
      const broken = {
        get name(): string {
          throw new Error("boom whsec_should_not_leak");
        },
        send: async () => {
          throw new Error("provider down");
        },
      } as unknown as SmsSender;
      const t = setup({ sender: broken });
      const res = await t.post(payload());
      expect(res.status).toBe(200);
      expect(res.body.error.http_code).toBe(500);
      expect(JSON.stringify(res.body)).not.toMatch(/boom|whsec|482913|9876543210/);
      expect(t.logs).toContain("[api] sms hook: unexpected error; code not sent");
      expect(t.logs.join(" ")).not.toMatch(/boom|whsec|482913|9876543210/);
      // A logger that throws cannot take it down either.
      const app2 = createApp({
        config: loadConfig({ NODE_ENV: "test" }),
        verifyToken: null,
        storeFor: () => new MemoryProfileStore(),
        smsHook: {
          secret: SECRET,
          gate: { admit: async () => "send" },
          sender: broken,
          now: () => NOW * 1000,
          log: () => {
            throw new Error("logger broken");
          },
        },
      });
      const r2 = await request(app2)
        .post("/api/v1/hooks/send-sms")
        .set("content-type", "application/json")
        .set(sign(payload()))
        .send(payload());
      expect(r2.status).toBe(200);
      expect(r2.body.error.http_code).toBe(500);
      // And it keeps serving: a valid request after all of that still works.
      const ok = await s.post(payload(), sign(payload(), "msg_after"));
      expect(ok.body).toEqual({});
      await new Promise((r) => setTimeout(r, 20));
      w.stop();
      expect(w.escaped).toEqual([]);
    });
  });

  it("answers http_code 503 in the hook's format when the hook is not configured", async () => {
    const app = createApp({
      config: loadConfig({ NODE_ENV: "test" }),
      verifyToken: null,
      storeFor: () => new MemoryProfileStore(),
    });
    const res = await request(app).post("/api/v1/hooks/send-sms").send("{}");
    expect(res.status).toBe(200);
    expect(res.body.error.http_code).toBe(503);
  });
});

describe("configuration", () => {
  it("accepts only a Supabase hook secret and a template with {code}", () => {
    expect(() => loadConfig({ NODE_ENV: "test", SMS_HOOK_SECRET: "plain-secret" })).toThrow();
    expect(loadConfig({ NODE_ENV: "test", SMS_HOOK_SECRET: SECRET }).SMS_HOOK_SECRET).toBe(SECRET);
    expect(() => loadConfig({ NODE_ENV: "test", SMS_TEMPLATE: "Your code" })).toThrow();
    expect(JSON.stringify(loadConfig({ NODE_ENV: "test", SMS_HOOK_SECRET: SECRET }))).not.toContain(KEY);
  });
  it("accepts only an exact international number in the hook's phone fields", () => {
    expect(hookPhone("919876543210")).toBe("+919876543210");
    expect(hookPhone("+919876543210")).toBe("+919876543210");
    for (const bad of [
      "+91 98765 43210",
      "+91-98765-43210",
      "tel:+919876543210",
      "+919876543210;ext=1",
      "９１９８７６５４３２１０",
      "",
      "+",
      "1234567",
      "1234567890123456",
      42,
      null,
      ["919876543210"],
      {},
    ])
      expect(hookPhone(bad), String(bad)).toBeNull();
  });
});
