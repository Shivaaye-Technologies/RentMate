/**
 * Pure rules behind the (app) layout's 18+ gate and the session context.
 *
 * Regression (screen recording, 2026-12-03): the app jumped between Home, Vibes, Likes and Chat about every two
 * seconds. Each API 401 forced a session refresh; every TOKEN_REFRESHED gave the session context a new object; the
 * (app) layout re-ran its declaration check on that new object and showed a full-screen spinner while it ran. That
 * spinner replaced the whole navigator, so the tabs unmounted and remounted (losing the selected tab), the remounted
 * screens fetched again, got 401 again, refreshed again, and so on.
 *
 * The rules below make a token refresh invisible to navigation:
 *  - the declaration check is keyed to the signed-in USER, not to the session object (tokens change, users don't);
 *  - once the gate has passed, a later check never blocks the screen again unless the answer is a definite "missing".
 */
import type { DeclarationStatus } from "./shared";

export type GateState = DeclarationStatus | "checking";

type SessionLike = { user?: { id?: string | null } | null } | null;

/** What the declaration check depends on. A new access token for the same user does not change it. */
export function declarationCheckKey(ready: boolean, session: SessionLike): string | null {
  const id = session?.user?.id;
  return ready && id ? id : null;
}

/** The state to show while a check starts: block only the first time; never unmount an app that already passed. */
export function gateWhileChecking(current: GateState): GateState {
  return current === "declared" ? "declared" : "checking";
}

/** The state after a check returns. A passed gate stays passed through transient errors; only "missing" re-locks. */
export function gateAfterCheck(current: GateState, result: DeclarationStatus): GateState {
  if (current === "declared" && result !== "missing" && result !== "declared") return "declared";
  return result;
}

/** True when the navigator must be replaced by a full-screen state (spinner, error or declaration screen). */
export function gateBlocksNavigator(gate: GateState, isDeclarationRoute: boolean): boolean {
  if (gate === "declared") return false;
  if (gate === "checking") return true;
  return !isDeclarationRoute || gate !== "missing";
}
