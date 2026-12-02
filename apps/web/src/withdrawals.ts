/**
 * Companion withdrawals (supabase/migrations/20261203110000_companion_withdrawals.sql). Withdrawals come only from
 * earnings, never from tokens; each one is approved by a second person, processed automatically, and confirmed by
 * the payout provider. Live payouts are locked off: only the sandbox provider exists. These helpers only word what
 * the database says. Shared with the Android app.
 */
export interface WithdrawalStatus {
  withdrawable: number;
  min_tokens: number;
  paise_per_token: number | null;
  blockers: string[];
}

export interface Withdrawal {
  id: string;
  tokens: number;
  amount_paise: number;
  status: string;
  failure_reason: string | null;
  created_at: string;
  paid_at: string | null;
}

const BLOCKER_TEXT: Record<string, string> = {
  withdrawals_off: "Withdrawals are not available yet.",
  testers_only: "Withdrawals are in testing and only work for test accounts.",
  no_rate: "Withdrawals are not available yet.",
  not_companion: "Only approved companions can withdraw earnings.",
  kyc: "Verify your government ID (Profile → Verification).",
  premium: "An active Premium membership is required.",
  suspended: "Withdrawals are not available for this account.",
  payout_account: "Add and verify a bank account with RentMate's payout partner.",
  open_request: "You already have a withdrawal in progress.",
};

/** What stands between the companion and a withdrawal, without repeating the same sentence. */
export function withdrawalBlockerText(blockers: string[]): string[] {
  return [...new Set(blockers.map((b) => BLOCKER_TEXT[b] ?? "Withdrawals are not available right now."))];
}

export const WITHDRAWAL_STATUS: Record<string, string> = {
  requested: "Waiting for approval",
  approved: "Approved, sending soon",
  processing: "Sending",
  submitted: "Sent to the bank",
  paid: "Paid",
  failed: "Not paid: earnings returned",
  rejected: "Declined: earnings returned",
  cancelled: "Cancelled: earnings returned",
  needs_review: "Being checked by RentMate",
};

/** "₹1,000.00" from paise, never rounding money away. */
export function rupeesFromPaise(paise: number): string {
  const sign = paise < 0 ? "-" : "";
  const abs = Math.abs(Math.trunc(paise));
  const rupees = Math.floor(abs / 100).toLocaleString("en-IN");
  return `${sign}₹${rupees}.${String(abs % 100).padStart(2, "0")}`;
}

/** The amount a request would pay at the approved rate, or null when no rate is approved. */
export function withdrawalAmount(tokens: number, paisePerToken: number | null): string | null {
  return paisePerToken && Number.isInteger(tokens) && tokens > 0
    ? rupeesFromPaise(tokens * paisePerToken)
    : null;
}

/** A companion may cancel only before the payout is being sent. */
export function canCancelWithdrawal(w: Pick<Withdrawal, "status">): boolean {
  return w.status === "requested" || w.status === "approved";
}

/** A fresh request key per attempt, reused for retries of that attempt. */
export function newWithdrawalRequestKey(): string {
  const c = globalThis.crypto;
  return c && "randomUUID" in c
    ? `w-${c.randomUUID()}`
    : `w-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}
