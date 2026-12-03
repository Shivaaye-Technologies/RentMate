import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { checkStates, progress, statesFromBooleans } from "./verificationStates";

describe("shared verification states (website and Android)", () => {
  const kinds = ["phone", "email", "selfie"] as const;
  it("maps server rows; anything missing or unknown is never verified", () => {
    const st = checkStates(
      [
        { kind: "phone", state: "verified" },
        { kind: "email", state: "pending" },
        { kind: "selfie", state: "approved-by-client" },
      ],
      [...kinds],
    );
    expect(st).toEqual({ phone: "verified", email: "pending", selfie: "unknown" });
    expect(progress(st)).toMatchObject({ done: 1, total: 3 });
  });
  it("falls back to the older booleans without inventing a result", () => {
    expect(statesFromBooleans({ phone: true }, [...kinds])).toEqual({
      phone: "verified",
      email: "not_started",
      selfie: "not_started",
    });
    expect(statesFromBooleans(null, [...kinds]).phone).toBe("unknown");
  });
  it("both clients read the same per-check RPC", () => {
    const web = readFileSync(join(__dirname, "components", "VerificationPanel.tsx"), "utf8");
    const android = readFileSync(
      join(__dirname, "..", "..", "mobile", "app", "(app)", "verification.tsx"),
      "utf8",
    );
    for (const src of [web, android]) expect(src).toContain('rpc("my_verification_progress")');
  });
});
