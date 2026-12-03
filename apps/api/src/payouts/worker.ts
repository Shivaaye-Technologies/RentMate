import { createHash } from "node:crypto";
import type { ClaimedPayout, PayoutStore } from "./store.js";

/**
 * What the provider said. "accepted": it took the payout (ref is its reference; it may settle at once, as the sandbox
 * does, or later by signed webhook). "rejected": it CONFIRMED it did not and will not pay (invalid account, refused
 * request), so the reserved earnings may return. Anything else, including a timeout, must be thrown: the outcome is
 * unknown, the payout may have been accepted, and the earnings stay reserved.
 */
export type SubmitResult =
  | { outcome: "accepted"; ref: string; settled?: "paid" | "failed"; reason?: string }
  | { outcome: "rejected"; reason: string };

/**
 * A payout provider. `submit` must be idempotent on `idempotencyKey`: submitting the same payout again returns the
 * same reference and never pays twice. A thrown error means "outcome unknown": the worker retries with the same key
 * and never releases the earnings because of it.
 */
export interface PayoutProvider {
  readonly name: "sandbox";
  submit(p: { idempotencyKey: string; amountPaise: number; beneficiaryRef: string }): Promise<SubmitResult>;
}

/**
 * The only provider in this build. It never contacts a bank or moves money. References are derived from the
 * idempotency key, so a resubmission gets the same reference. Test beneficiary prefixes: "fail_" is accepted and then
 * settles as failed (the bank returned it), "reject_" is refused outright, "down_" throws before acceptance, and
 * "lost_" throws after acceptance (a timeout hiding an accepted payout), so testers can exercise every path.
 */
/** The sandbox's reference for a payout key (deterministic, so a resubmission gets the same reference). */
export function sandboxRef(idempotencyKey: string): string {
  return `sbx_${createHash("sha256").update(idempotencyKey).digest("hex").slice(0, 24)}`;
}

export class SandboxPayoutProvider implements PayoutProvider {
  readonly name = "sandbox" as const;
  async submit(p: {
    idempotencyKey: string;
    amountPaise: number;
    beneficiaryRef: string;
  }): Promise<SubmitResult> {
    if (p.beneficiaryRef.startsWith("down_")) throw new Error("Sandbox provider unavailable");
    if (p.beneficiaryRef.startsWith("reject_")) {
      return { outcome: "rejected", reason: "Sandbox: invalid beneficiary account" };
    }
    const ref = sandboxRef(p.idempotencyKey);
    if (p.beneficiaryRef.startsWith("lost_"))
      throw new Error("Sandbox: timed out after the payout was accepted");
    return p.beneficiaryRef.startsWith("fail_")
      ? { outcome: "accepted", ref, settled: "failed", reason: "Sandbox: the bank returned the payout" }
      : { outcome: "accepted", ref, settled: "paid" };
  }
}

export interface PayoutRun {
  claimed: number;
  submitted: number;
  paid: number;
  failed: number;
  retried: number;
  /** Unknown outcome after the last attempt: in review, earnings still reserved. */
  review: number;
}

/**
 * One pass: claim due payouts and submit each. A payout whose submission throws is scheduled for a retry with backoff
 * (the database gives up after the maximum attempts and returns the earnings). Errors are logged without amounts or
 * bank references. Safe to run in several processes: claims are exclusive and leased.
 */
export async function processPayouts(
  store: PayoutStore,
  provider: PayoutProvider,
  limit = 20,
): Promise<PayoutRun> {
  const run: PayoutRun = { claimed: 0, submitted: 0, paid: 0, failed: 0, retried: 0, review: 0 };
  const claimed: ClaimedPayout[] = await store.claim(limit);
  run.claimed = claimed.length;
  for (const p of claimed) {
    let result: SubmitResult;
    try {
      result = await provider.submit({
        idempotencyKey: p.idempotencyKey,
        amountPaise: p.amountPaise,
        beneficiaryRef: p.beneficiaryRef,
      });
    } catch (err) {
      // Unknown outcome (timeout, network error, provider error): retried with the same key; after the last attempt
      // the database sends it to review with the earnings still reserved. Never released here.
      const reason = err instanceof Error ? err.message : "Provider error";
      const outcome = await store.markRetry(p.id, reason);
      if (outcome === "needs_review") run.review++;
      else run.retried++;
      continue;
    }
    if (result.outcome === "rejected") {
      // Confirmed by the provider: nothing was or will be paid, so the earnings return.
      await store.markRejected(p.id, result.reason);
      run.failed++;
      continue;
    }
    await store.markSubmitted(p.id, result.ref);
    run.submitted++;
    if (result.settled) {
      const outcome = await store.recordEvent({
        eventId: `${provider.name}:${result.ref}:${result.settled}`,
        kind: "payout",
        reference: result.ref,
        status: result.settled,
        reason: result.reason ?? null,
        creatorId: null,
        accountLast4: null,
        payoutKey: p.idempotencyKey,
      });
      if (outcome === "paid") run.paid++;
      if (outcome === "failed") run.failed++;
    }
  }
  return run;
}

/** Runs the payout worker on a timer. Never overlaps itself; a failed pass is logged and retried next tick. */
export function startPayoutWorker(store: PayoutStore, provider: PayoutProvider, everyMs = 60_000) {
  let running = false;
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      const r = await processPayouts(store, provider);
      if (r.claimed > 0) console.log(`[api] payouts: ${JSON.stringify(r)}`);
    } catch (err) {
      console.error("[api] payout worker failed:", err instanceof Error ? err.message : err);
    } finally {
      running = false;
    }
  };
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  void tick();
  return () => clearInterval(timer);
}
