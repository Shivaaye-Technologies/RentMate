import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { WithdrawalPanel } from "./market/WithdrawalPanel";
import { marketError } from "./market/marketText";
import {
  WITHDRAWAL_STATUS,
  canCancelWithdrawal,
  newWithdrawalRequestKey,
  rupeesFromPaise,
  withdrawalAmount,
  withdrawalBlockerText,
} from "./withdrawals";

describe("withdrawal amounts", () => {
  it("formats paise exactly, in the Indian style", () => {
    expect(rupeesFromPaise(100000)).toBe("₹1,000.00");
    expect(rupeesFromPaise(12345678)).toBe("₹1,23,456.78");
    expect(rupeesFromPaise(5)).toBe("₹0.05");
    expect(rupeesFromPaise(-250)).toBe("-₹2.50");
  });

  it("shows an amount only with an approved rate and a whole number of tokens", () => {
    expect(withdrawalAmount(1000, 100)).toBe("₹1,000.00");
    expect(withdrawalAmount(1000, null)).toBeNull();
    expect(withdrawalAmount(10.5, 100)).toBeNull();
    expect(withdrawalAmount(0, 100)).toBeNull();
  });
});

describe("withdrawal wording", () => {
  it("explains every blocker once, in plain words", () => {
    expect(withdrawalBlockerText(["withdrawals_off", "no_rate", "kyc"])).toEqual([
      "Withdrawals are not available yet.",
      "Verify your government ID (Profile → Verification).",
    ]);
    expect(withdrawalBlockerText(["something_new"])).toEqual(["Withdrawals are not available right now."]);
  });

  it("labels every status the database uses", () => {
    for (const s of [
      "requested",
      "approved",
      "processing",
      "submitted",
      "paid",
      "failed",
      "rejected",
      "cancelled",
      "needs_review",
    ]) {
      expect(WITHDRAWAL_STATUS[s]).toBeTruthy();
    }
  });

  it("lets companions cancel only before the payout is being sent", () => {
    expect(canCancelWithdrawal({ status: "requested" })).toBe(true);
    expect(canCancelWithdrawal({ status: "approved" })).toBe(true);
    expect(canCancelWithdrawal({ status: "processing" })).toBe(false);
    expect(canCancelWithdrawal({ status: "submitted" })).toBe(false);
    expect(canCancelWithdrawal({ status: "paid" })).toBe(false);
  });

  it("uses unique request keys", () => {
    expect(new Set(Array.from({ length: 100 }, newWithdrawalRequestKey)).size).toBe(100);
  });

  it("shows the database's own refusal wording", () => {
    expect(marketError({ code: "P0001", message: "Add and verify a bank account before withdrawing." })).toBe(
      "Add and verify a bank account before withdrawing.",
    );
  });

  it("renders the panel stating that no real money moves yet", () => {
    const html = renderToStaticMarkup(createElement(WithdrawalPanel));
    expect(html).toContain("no real money is sent yet");
  });
});

describe("withdrawal statuses match the database", () => {
  it("covers every status in the withdrawal_requests check constraint", async () => {
    const { readFileSync } = await import("node:fs");
    const sql = readFileSync(
      new URL("../../../supabase/migrations/20261203110000_companion_withdrawals.sql", import.meta.url),
      "utf8",
    );
    const m = /status text not null default 'requested' check \(status in \(([^)]*)\)\)/.exec(sql);
    const statuses = [...(m?.[1] ?? "").matchAll(/'([a-z_]+)'/g)].map((x) => x[1]);
    expect(statuses.length).toBeGreaterThan(5);
    expect(statuses.filter((s) => !(s in WITHDRAWAL_STATUS))).toEqual([]);
  });
});
