// Regression for the 2-second automatic tab switching (screen recording, 2026-12-03).
import { describe, expect, it } from "vitest";
import { declarationCheckKey, gateAfterCheck, gateBlocksNavigator, gateWhileChecking } from "../lib/appGate";

const session = (token: string) => ({ access_token: token, user: { id: "user-1" } });

describe("18+ gate never unmounts the tabs on a token refresh", () => {
  it("a new access token for the same user does not change the check key", () => {
    const keys = new Set<string | null>();
    for (let i = 0; i < 30; i++) keys.add(declarationCheckKey(true, session(`token-${i}`)));
    expect([...keys]).toEqual(["user-1"]);
  });

  it("the key changes only when the user changes or signs out", () => {
    expect(declarationCheckKey(true, { user: { id: "user-2" } })).toBe("user-2");
    expect(declarationCheckKey(true, null)).toBeNull();
    expect(declarationCheckKey(false, session("t"))).toBeNull();
  });

  it("re-checking an app that already passed keeps the navigator mounted, through repeated checks", () => {
    let gate = gateAfterCheck("checking", "declared");
    for (let i = 0; i < 50; i++) {
      gate = gateWhileChecking(gate);
      expect(gateBlocksNavigator(gate, false)).toBe(false);
      gate = gateAfterCheck(gate, i % 2 ? "declared" : { error: "Network error" });
      expect(gateBlocksNavigator(gate, false)).toBe(false);
    }
    expect(gate).toBe("declared");
  });

  it("the first check still blocks, and a definite 'missing' still locks the app", () => {
    expect(gateBlocksNavigator(gateWhileChecking("checking"), false)).toBe(true);
    expect(gateAfterCheck("declared", "missing")).toBe("missing");
    expect(gateBlocksNavigator("missing", false)).toBe(true);
    expect(gateBlocksNavigator("missing", true)).toBe(false);
    expect(gateBlocksNavigator({ error: "x" }, false)).toBe(true);
  });
});
