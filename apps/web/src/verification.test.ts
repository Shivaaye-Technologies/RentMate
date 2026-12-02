import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { VerificationPanel } from "./components/VerificationPanel";
import { marketError } from "./market/marketText";
import {
  companionBlockerText,
  verificationErrorMessage,
  verificationSteps,
  type VerificationStatus,
} from "./verification";

const status = (over: Partial<VerificationStatus> = {}): VerificationStatus => ({
  phone: false,
  email: false,
  selfie: false,
  government_id: false,
  enforced: false,
  member_ready: false,
  companion_ready: false,
  ...over,
});

describe("verification steps", () => {
  it("never shows a check as done unless the database returned true", () => {
    expect(verificationSteps(null, true).every((s) => !s.done)).toBe(true);
    const partial = { phone: true, email: "yes" } as unknown as VerificationStatus;
    expect(verificationSteps(partial, false).map((s) => s.done)).toEqual([true, false, false]);
  });

  it("shows members three checks and companions four", () => {
    expect(verificationSteps(status(), false).map((s) => s.kind)).toEqual(["phone", "email", "selfie"]);
    expect(verificationSteps(status({ government_id: true }), true).map((s) => [s.kind, s.done])).toEqual([
      ["phone", false],
      ["email", false],
      ["selfie", false],
      ["government_id", true],
    ]);
  });

  it("renders without claiming anything before the status loads", () => {
    const html = renderToStaticMarkup(createElement(VerificationPanel, { companion: true }));
    expect(html).toContain("Checking…");
    expect(html).not.toContain(">Done<");
    expect(html).toContain("Government ID and age (companions)");
  });
});

describe("verification refusals", () => {
  it("names the missing checks from the database detail", () => {
    expect(verificationErrorMessage({ code: "P0001", details: "verification:phone,email" })).toBe(
      "Verify your phone number and email address first. Open Profile → Verification to finish.",
    );
    expect(verificationErrorMessage({ details: "verification:phone,email,selfie,government_id" })).toBe(
      "Verify your phone number, email address, selfie and government ID first. Open Profile → Verification to finish.",
    );
  });

  it("explains companion eligibility without exposing anything private", () => {
    expect(verificationErrorMessage({ details: "companion:premium" })).toMatch(/Premium membership/);
    expect(verificationErrorMessage({ details: "companion:verification,premium" })).toMatch(
      /identity and age/,
    );
    expect(verificationErrorMessage({ details: "companion:not_approved" })).toMatch(/not available/);
  });

  it("ignores other errors and unknown kinds", () => {
    expect(verificationErrorMessage(null)).toBeNull();
    expect(verificationErrorMessage({ code: "23514", details: "contact:phone" })).toBeNull();
    expect(verificationErrorMessage({ details: "verification:unknown" })).toBeNull();
  });

  it("booking errors use the same wording", () => {
    expect(marketError({ code: "P0001", message: "raw", details: "companion:premium" })).toMatch(/Premium/);
    expect(marketError({ code: "P0001", message: "raw text" })).toBe("raw text");
  });

  it("tells companions what blocks their bookings", () => {
    expect(companionBlockerText(["verification", "premium"])).toEqual([
      "Finish phone, email, selfie and government ID verification.",
      "An active Premium membership is required to take bookings.",
    ]);
  });
});
