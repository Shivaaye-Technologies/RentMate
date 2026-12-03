import { createClient, type SupabaseClient } from "@supabase/supabase-js";

export interface ClaimedPayout {
  id: string;
  amountPaise: number;
  beneficiaryRef: string;
  /** "payout:<id>": the provider's idempotency key, so a re-claimed payout is never paid twice. */
  idempotencyKey: string;
  attempt: number;
}

export interface PayoutEvent {
  eventId: string;
  kind: "payout" | "beneficiary";
  reference: string;
  status: string;
  reason: string | null;
  creatorId: string | null;
  accountLast4: string | null;
  /** Our payout key ("payout:<id>"), when the provider echoes it: settles a payout whose submission timed out. */
  payoutKey?: string | null;
}

/**
 * Database side of payouts. Every call presents the 'payouts' integration secret to a security-definer function; the
 * database decides what is due (approved, sandbox on, live locked off), keeps each provider event once, and moves the
 * reserved earnings.
 */
export interface PayoutStore {
  claim(limit: number): Promise<ClaimedPayout[]>;
  markSubmitted(id: string, providerRef: string): Promise<void>;
  /**
   * Unknown outcome: returns "retry", or "needs_review" after the maximum attempts (earnings stay reserved; a person
   * reconciles with the provider). Never releases the earnings.
   */
  markRetry(id: string, reason: string): Promise<string>;
  /** Confirmed provider rejection before acceptance: releases the reserved earnings. Returns "failed". */
  markRejected(id: string, reason: string): Promise<string>;
  /** Returns the outcome ("paid", "failed", "duplicate", "needs_review", ...). */
  recordEvent(e: PayoutEvent): Promise<string>;
}

export class SupabasePayoutStore implements PayoutStore {
  private db: SupabaseClient;

  constructor(
    url: string,
    publishableKey: string,
    private readonly secret: string,
  ) {
    this.db = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async claim(limit: number) {
    const { data, error } = await this.db.rpc("payouts_claim", { p_secret: this.secret, p_limit: limit });
    if (error) throw new Error(error.message);
    return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
      id: String(r.id),
      amountPaise: Number(r.amount_paise),
      beneficiaryRef: String(r.beneficiary_ref),
      idempotencyKey: String(r.idempotency_key),
      attempt: Number(r.attempt),
    }));
  }

  async markSubmitted(id: string, providerRef: string) {
    const { error } = await this.db.rpc("payouts_mark_submitted", {
      p_secret: this.secret,
      p_id: id,
      p_provider_ref: providerRef,
    });
    if (error) throw new Error(error.message);
  }

  async markRetry(id: string, reason: string) {
    const { data, error } = await this.db.rpc("payouts_mark_retry", {
      p_secret: this.secret,
      p_id: id,
      p_reason: reason.slice(0, 300),
    });
    if (error) throw new Error(error.message);
    return String(data ?? "retry");
  }

  async markRejected(id: string, reason: string) {
    const { data, error } = await this.db.rpc("payouts_mark_rejected", {
      p_secret: this.secret,
      p_id: id,
      p_reason: reason.slice(0, 300),
    });
    if (error) throw new Error(error.message);
    return String(data ?? "failed");
  }

  async recordEvent(e: PayoutEvent) {
    const { data, error } = await this.db.rpc("payouts_record_event", {
      p_secret: this.secret,
      p_event: e.eventId,
      p_kind: e.kind,
      p_reference: e.reference,
      p_status: e.status,
      p_reason: e.reason,
      p_creator: e.creatorId,
      p_last4: e.accountLast4,
      p_payout_key: e.payoutKey ?? null,
    });
    if (error) throw new Error(error.message);
    return String(data ?? "unknown");
  }
}
