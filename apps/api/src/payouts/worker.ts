import { createHash } from "node:crypto";
import type { ClaimedPayout, PayoutStore } from "./store.js";

export interface SubmitResult {
  /** The provider's payout reference (unique). */
  ref: string;
  /** Set when the provider settles synchronously (the sandbox does); otherwise a signed webhook reports it later. */
  settled?: "paid" | "failed";
  reason?: string;
}

/**
 * A payout provider. `submit` must be idempotent on `idempotencyKey`: submitting the same payout again returns the
 * same reference and never pays twice. A thrown error means "not accepted, safe to retry".
 */
export interface PayoutProvider {
  readonly name: "sandbox";
  submit(p: { idempotencyKey: string; amountPaise: number; beneficiaryRef: string }): Promise<SubmitResult>;
}

/**
 * The only provider in this build. It never contacts a bank or moves money. References are derived from the
 * idempotency key, so a resubmission gets the same reference. A beneficiary reference starting with "fail_" settles
 * as failed and one starting with "down_" throws, so testers can exercise every path.
 */
export class SandboxPayoutProvider implements PayoutProvider {
  readonly name = "sandbox" as const;
  async submit(p: {
    idempotencyKey: string;
    amountPaise: number;
    beneficiaryRef: string;
  }): Promise<SubmitResult> {
    if (p.beneficiaryRef.startsWith("down_")) throw new Error("Sandbox provider unavailable");
    const ref = `sbx_${createHash("sha256").update(p.idempotencyKey).digest("hex").slice(0, 24)}`;
    return p.beneficiaryRef.startsWith("fail_")
      ? { ref, settled: "failed", reason: "Sandbox: account rejected the payout" }
      : { ref, settled: "paid" };
  }
}

export interface PayoutRun {
  claimed: number;
  submitted: number;
  paid: number;
  failed: number;
  retried: number;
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
  const run: PayoutRun = { claimed: 0, submitted: 0, paid: 0, failed: 0, retried: 0 };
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
      const reason = err instanceof Error ? err.message : "Provider error";
      const outcome = await store.markRetry(p.id, reason);
      if (outcome === "failed") run.failed++;
      else run.retried++;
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
