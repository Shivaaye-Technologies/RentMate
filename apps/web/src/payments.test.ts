import { describe, expect, it } from "vitest";
import { REASON } from "./components/WalletPanel";
import { PaymentError, newOrderRequestKey, orderOutcome, priceLabel, startOrder } from "./payments";

const ok = (body: unknown, status = 200) =>
  (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;

describe("token purchases", () => {
  it("sends only the package and request key, never an amount", async () => {
    let sent: { url: string; body: unknown; auth: string | null } | null = null;
    const fetchFn = (async (url: string, init: RequestInit) => {
      sent = {
        url,
        body: JSON.parse(String(init.body)),
        auth: new Headers(init.headers).get("authorization"),
      };
      return new Response(
        JSON.stringify({
          order_id: "o1",
          razorpay_order_id: "order_T1",
          amount_paise: 11682,
          currency: "INR",
          tokens: 100,
          key_id: "rzp_test_X",
        }),
      );
    }) as unknown as typeof fetch;
    const o = await startOrder("jwt", "starter", "o-abcdef0123", fetchFn, "https://api.test");
    expect(sent).toEqual({
      url: "https://api.test/api/v1/payments/orders",
      body: { package: "starter", request_key: "o-abcdef0123" },
      auth: "Bearer jwt",
    });
    expect(o.amount_paise).toBe(11682);
  });

  it("refuses to open a checkout with anything but a test key", async () => {
    const live = ok({
      order_id: "o",
      razorpay_order_id: "order_X",
      amount_paise: 1,
      currency: "INR",
      key_id: "rzp_live_X",
    });
    await expect(startOrder("jwt", "starter", "o-abcdef0123", live, "https://api.test")).rejects.toThrow(
      PaymentError,
    );
  });

  it("shows the server's refusal", async () => {
    const refused = ok({ error: "Token purchases are in testing and only work for test accounts." }, 409);
    await expect(startOrder("jwt", "starter", "o-abcdef0123", refused, "https://api.test")).rejects.toThrow(
      "only work for test accounts",
    );
  });

  it("request keys match what the API accepts", () => {
    for (let i = 0; i < 50; i++) expect(newOrderRequestKey()).toMatch(/^[A-Za-z0-9_-]{8,100}$/);
  });

  it("formats prices from paise", () => {
    expect(priceLabel({ total_paise: 11682, currency: "INR" })).toBe("₹116.82");
    expect(priceLabel({ total_paise: 5309900, currency: "INR" })).toBe("₹53,099.00");
  });

  it("treats only the server's paid status as done", () => {
    expect(orderOutcome("paid")).toBe("done");
    expect(orderOutcome("pending")).toBe("waiting");
    expect(orderOutcome("created")).toBe("waiting");
    expect(orderOutcome("failed")).toBe("failed");
    expect(orderOutcome("needs_review")).toBe("review");
    expect(orderOutcome(null)).toBe("waiting");
  });
});

describe("wallet history labels", () => {
  it("label every reason the database allows in the token ledger (newest constraint)", async () => {
    const { readdirSync, readFileSync } = await import("node:fs");
    const dir = new URL("../../../supabase/migrations/", import.meta.url);
    let latest: string[] = [];
    for (const f of readdirSync(dir).sort()) {
      const sql = readFileSync(new URL(f, dir), "utf8");
      const m = /add constraint token_ledger_reason_check check \(reason in \(([^)]*)\)\)/.exec(sql);
      if (m) latest = [...m[1].matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    }
    expect(latest.length).toBeGreaterThan(10);
    expect(latest.filter((r) => !(r in REASON))).toEqual([]);
  });
});

describe("payment review resolutions", () => {
  it("label exactly the resolutions the database allows", async () => {
    const { RESOLUTION_LABEL } = await import("./market/PaymentReview");
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL("../../../supabase/migrations/20261203130000_audit_fixes.sql", import.meta.url),
      "utf8",
    );
    const m = /resolution text not null check \(resolution in \(([^)]*)\)\)/.exec(sql);
    const allowed = [...(m?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((x) => x[1]).sort();
    expect(allowed).toEqual(Object.keys(RESOLUTION_LABEL).sort());
  });
});
