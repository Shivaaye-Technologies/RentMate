import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { GiftButton } from "./components/GiftButton";
import { EarningsPanel } from "./market/EarningsPanel";
import { clawbackNotice, earningsLines, newGiftRequestKey, type EarningsSummary } from "./gifts";

const summary = (over: Partial<EarningsSummary> = {}): EarningsSummary => ({
  available: 240,
  reserved: 0,
  paid_out: 0,
  booking_tokens: 160,
  gift_tokens: 80,
  ...over,
});

describe("gift request keys", () => {
  it("are unique per tap and long enough for the database (8 to 160 characters)", () => {
    const keys = new Set(Array.from({ length: 200 }, () => newGiftRequestKey()));
    expect(keys.size).toBe(200);
    for (const k of keys) expect(k.length).toBeGreaterThanOrEqual(8);
    for (const k of keys) expect(k.length).toBeLessThanOrEqual(160);
  });
});

describe("earnings wording", () => {
  it("shows each balance separately, with nothing before the data loads", () => {
    expect(earningsLines(null)).toEqual([]);
    expect(earningsLines(summary()).map((l) => [l.label, l.value])).toEqual([
      ["Available", 240],
      ["Reserved for withdrawal", 0],
      ["Paid out", 0],
      ["From bookings", 160],
      ["From gifts", 80],
    ]);
  });

  it("explains a negative balance after a clawback instead of a bare minus", () => {
    expect(clawbackNotice(summary())).toBeNull();
    expect(clawbackNotice(summary({ available: -50 }))).toBe(
      "A reversed booking or gift left 50 to recover. New earnings cover it first.",
    );
  });

  it("renders the earnings page saying earnings cannot be spent or gifted", () => {
    const html = renderToStaticMarkup(createElement(EarningsPanel));
    expect(html).toContain("can&#x27;t be spent or gifted");
  });
});

describe("gift button", () => {
  it("stays hidden until the database says the person is an approved companion", () => {
    const html = renderToStaticMarkup(
      createElement(GiftButton, { recipientId: "c", name: "Asha", contextType: "match", contextId: "m" }),
    );
    expect(html).toBe("");
  });
});
