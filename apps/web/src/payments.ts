/**
 * Web token purchases (supabase/migrations/20261203120000_web_token_payments.sql). Test mode only: the API accepts only
 * Razorpay test keys and the database keeps live payments locked off. The browser chooses a package; the server sets
 * the amount; only Razorpay's signed webhook credits tokens. Checkout's "success" callback only means "processing".
 */
import { apiBaseUrl } from "./api";

export interface PaymentPackage {
  code: string;
  tokens: number;
  bonus_tokens: number;
  total_paise: number;
  currency: string;
}

export interface StartedOrder {
  order_id: string;
  razorpay_order_id: string;
  amount_paise: number;
  currency: string;
  tokens: number;
  key_id: string;
}

export class PaymentError extends Error {}

/** One request key per purchase attempt (reused when the same attempt is retried). */
export function newOrderRequestKey(): string {
  const c = globalThis.crypto;
  return c && "randomUUID" in c
    ? `o-${c.randomUUID().replace(/-/g, "")}`
    : `o-${Date.now()}${Math.random().toString(36).slice(2, 12)}`;
}

/** "₹116.82" for a price in paise (INR only today). */
export function priceLabel(p: Pick<PaymentPackage, "total_paise" | "currency">): string {
  const rupees = Math.floor(p.total_paise / 100).toLocaleString("en-IN");
  const paise = String(p.total_paise % 100).padStart(2, "0");
  return p.currency === "INR" ? `₹${rupees}.${paise}` : `${p.currency} ${rupees}.${paise}`;
}

/** Asks the API to start a purchase. Sends only the package code and request key, never an amount. */
export async function startOrder(
  accessToken: string,
  pkg: string,
  requestKey: string,
  fetchFn: typeof fetch = fetch,
  base = apiBaseUrl(),
): Promise<StartedOrder> {
  const res = await fetchFn(`${base}/api/v1/payments/orders`, {
    method: "POST",
    headers: { "content-type": "application/json", Authorization: `Bearer ${accessToken}` },
    body: JSON.stringify({ package: pkg, request_key: requestKey }),
  });
  const body = (await res.json().catch(() => null)) as (StartedOrder & { error?: string }) | null;
  if (!res.ok || !body?.razorpay_order_id) {
    throw new PaymentError(body?.error ?? "Could not start the payment. Try again.");
  }
  if (!/^rzp_test_/.test(body.key_id)) {
    // Defence in depth: this build never opens a live checkout.
    throw new PaymentError("Payments are in testing only.");
  }
  return body;
}

/** Final states of an order as the database reports them. */
export function orderOutcome(status: string | null): "done" | "failed" | "review" | "waiting" {
  if (status === "paid") return "done";
  if (status === "failed") return "failed";
  if (status === "needs_review" || status === "refunded" || status === "refunded_shortfall") return "review";
  return "waiting";
}
