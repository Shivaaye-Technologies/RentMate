import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** One identity-verification result, normalised by the vendor adapter (no images, no full ID numbers). */
export interface VerificationResult {
  eventId: string;
  userId: string;
  kind: "selfie" | "government_id";
  status: "pending" | "verified" | "failed" | "expired" | "revoked";
  provider: string;
  reference: string;
  adult: boolean | null;
  gender: "female" | "male" | "other" | null;
  idLast4: string | null;
  expiresAt: string | null;
  /** When the vendor made this decision (inside the signed payload). Only newer decisions change anything. */
  decidedAt: string;
}

/**
 * Database side of verification. Presents the 'verification' integration secret to a security-definer function; the
 * database decides what is stored (a government ID that does not prove 18+ is stored as failed) and keeps each event
 * id once and applies only decisions newer than the one stored. Returns the stored status, or "duplicate" (replay),
 * "stale" (an older decision) or "contradictory" (conflicts with what is stored; never applied).
 */
export interface VerificationStore {
  record(result: VerificationResult): Promise<string>;
}

export class VerificationStoreError extends Error {
  constructor(
    message: string,
    readonly code?: string,
  ) {
    super(message);
  }
}

export class SupabaseVerificationStore implements VerificationStore {
  private db: SupabaseClient;

  constructor(
    url: string,
    publishableKey: string,
    private readonly secret: string,
  ) {
    this.db = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }

  async record(v: VerificationResult) {
    const { data, error } = await this.db.rpc("verification_record_result", {
      p_secret: this.secret,
      p_event: v.eventId,
      p_user: v.userId,
      p_kind: v.kind,
      p_status: v.status,
      p_provider: v.provider,
      p_ref: v.reference,
      p_decided_at: v.decidedAt,
      p_adult: v.adult,
      p_gender: v.gender,
      p_last4: v.idLast4,
      p_expires: v.expiresAt,
    });
    if (error) throw new VerificationStoreError(error.message ?? "Database error", error.code);
    return String(data ?? "unknown");
  }
}
