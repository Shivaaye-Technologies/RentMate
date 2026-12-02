/**
 * Razorpay Orders API (server side only). Test mode only in this build: config refuses any key that does not start
 * with "rzp_test_", and the database keeps live payments locked off. The key secret never leaves the server.
 */
export interface RazorpayApi {
  createOrder(o: { amountPaise: number; currency: string; receipt: string }): Promise<{ id: string }>;
}

export class RazorpayError extends Error {}

export class RazorpayClient implements RazorpayApi {
  constructor(
    private readonly keyId: string,
    private readonly keySecret: string,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {
    if (!/^rzp_test_[A-Za-z0-9]+$/.test(keyId)) {
      throw new RazorpayError("Only Razorpay test keys are allowed in this build.");
    }
  }

  async createOrder(o: { amountPaise: number; currency: string; receipt: string }) {
    const res = await this.fetchImpl("https://api.razorpay.com/v1/orders", {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Basic ${Buffer.from(`${this.keyId}:${this.keySecret}`).toString("base64")}`,
      },
      body: JSON.stringify({ amount: o.amountPaise, currency: o.currency, receipt: o.receipt.slice(0, 40) }),
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => null)) as { id?: unknown } | null;
    if (!res.ok || typeof body?.id !== "string" || !/^order_[A-Za-z0-9]+$/.test(body.id)) {
      // Never include the response body: it can echo account details.
      throw new RazorpayError(`Razorpay order failed (HTTP ${res.status})`);
    }
    return { id: body.id };
  }
}
