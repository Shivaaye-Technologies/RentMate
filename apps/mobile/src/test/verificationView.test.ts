import { describe, expect, it } from "vitest";
import {
  authErrorMessage,
  checkStates,
  isMissingRpc,
  normaliseIndianMobile,
  progress,
  statesFromBooleans,
} from "../lib/verificationView";

const kinds = ["phone", "email", "selfie"] as const;

describe("verification view", () => {
  it("never shows a check as verified unless the server said so", () => {
    expect(checkStates(null, [...kinds])).toEqual({ phone: "unknown", email: "unknown", selfie: "unknown" });
    expect(
      checkStates(
        [
          { kind: "phone", state: "verified" },
          { kind: "selfie", state: "approved-by-client" },
        ],
        [...kinds],
      ),
    ).toEqual({ phone: "verified", email: "unknown", selfie: "unknown" });
    expect(checkStates([{ kind: "selfie", state: "pending" }], ["selfie"]).selfie).toBe("pending");
  });
  it("falls back to the older boolean status", () => {
    expect(statesFromBooleans({ phone: true, email: false }, [...kinds])).toEqual({
      phone: "verified",
      email: "not_started",
      selfie: "not_started",
    });
    expect(statesFromBooleans(null, ["phone"]).phone).toBe("unknown");
  });
  it("counts progress", () => {
    expect(progress({ a: "verified", b: "pending", c: "verified" })).toEqual({
      done: 2,
      total: 3,
      ratio: 2 / 3,
    });
    expect(progress({}).ratio).toBe(0);
  });
  it("normalises Indian mobile numbers", () => {
    expect(normaliseIndianMobile("98765 43210")).toBe("+919876543210");
    expect(normaliseIndianMobile("+91-98765-43210")).toBe("+919876543210");
    expect(normaliseIndianMobile("09876543210")).toBe("+919876543210");
    expect(normaliseIndianMobile("12345 67890")).toBeNull();
    expect(normaliseIndianMobile("98765")).toBeNull();
  });
  it("explains Supabase Auth errors honestly", () => {
    expect(authErrorMessage({ message: "Unsupported phone provider", status: 400 })).toMatch(
      /isn't switched on/,
    );
    expect(authErrorMessage({ message: "Token has expired or is invalid", status: 403 })).toMatch(
      /wrong or has expired/,
    );
    expect(
      authErrorMessage({
        message: "For security purposes, you can only request this after 60 seconds",
        status: 429,
      }),
    ).toMatch(/Too many/);
    expect(authErrorMessage({ message: "fetch failed" })).toMatch(/Can't reach/);
  });
  it("recognises a server that has not been updated yet", () => {
    expect(isMissingRpc({ code: "PGRST202" })).toBe(true);
    expect(isMissingRpc({ message: "Could not find the function public.my_verification_progress" })).toBe(
      true,
    );
    expect(isMissingRpc({ code: "42501" })).toBe(false);
  });
});
