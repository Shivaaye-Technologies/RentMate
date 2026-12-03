/**
 * Gifts and companion earnings (supabase/migrations/20261203100000_earnings_ledgers_and_gifts.sql). A gift is a
 * purchase of a catalogue item for a companion: the sender's tokens pay for it, and the companion's earnings (not
 * their wallet) receive the price minus RentMate's commission. The database decides everything; these helpers only
 * call it and word the results. Shared with the Android app.
 */
export type GiftContext = "booking" | "call" | "match";

export interface GiftItem {
  gift_key: string;
  name: string;
  token_price: number;
}

export interface EarningsSummary {
  available: number;
  reserved: number;
  paid_out: number;
  booking_tokens: number;
  gift_tokens: number;
}

/** A fresh request key per tap: a retried network call reuses it, so a gift is never charged twice. */
export function newGiftRequestKey(): string {
  const c = globalThis.crypto;
  return c && "randomUUID" in c
    ? `g-${c.randomUUID()}`
    : `g-${Date.now()}-${Math.random().toString(36).slice(2, 12)}`;
}

/** Plain-language wording for each balance (earnings are tokens of value earned, never spendable tokens). */
export function earningsLines(e: EarningsSummary | null): { label: string; value: number; hint: string }[] {
  if (!e) return [];
  return [
    { label: "Available", value: e.available, hint: "Earned from completed bookings and gifts." },
    { label: "Reserved for withdrawal", value: e.reserved, hint: "Held while a withdrawal is processed." },
    { label: "Paid out", value: e.paid_out, hint: "Already withdrawn." },
    { label: "From bookings", value: e.booking_tokens, hint: "Net of reversed bookings." },
    { label: "From gifts", value: e.gift_tokens, hint: "Net of refunded gifts." },
  ];
}

/** A negative available balance only follows a reversal after a payout; explain it instead of showing a bare number. */
export function clawbackNotice(e: EarningsSummary | null): string | null {
  return e && e.available < 0
    ? `A reversed booking or gift left ${Math.abs(e.available)} to recover. New earnings cover it first.`
    : null;
}
