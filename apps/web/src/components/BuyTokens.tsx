import { useEffect, useRef, useState } from "react";
import {
  newOrderRequestKey,
  orderOutcome,
  priceLabel,
  startOrder,
  type PaymentPackage,
  type StartedOrder,
} from "../payments";
import { supabase } from "../supabase";

type RazorpayCtor = new (options: Record<string, unknown>) => { open: () => void };

/** Loads Razorpay's checkout script once (allowed by the site's Content-Security-Policy). */
function loadCheckout(): Promise<RazorpayCtor> {
  const w = window as unknown as { Razorpay?: RazorpayCtor };
  if (w.Razorpay) return Promise.resolve(w.Razorpay);
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = "https://checkout.razorpay.com/v1/checkout.js";
    s.async = true;
    s.onload = () => (w.Razorpay ? resolve(w.Razorpay) : reject(new Error("Checkout did not load")));
    s.onerror = () => reject(new Error("Checkout could not load. Check your connection."));
    document.head.appendChild(s);
  });
}

/**
 * Buy tokens (test mode). Packages and prices come from the approved configuration on the server. After checkout, the
 * page waits for the server to confirm the payment (Razorpay's signed webhook); it never credits anything itself.
 */
export function BuyTokens({ onPaid }: { onPaid: () => void }) {
  const [packages, setPackages] = useState<PaymentPackage[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const keys = useRef<Record<string, string>>({});

  useEffect(() => {
    let live = true;
    void supabase.rpc("payment_packages").then(({ data }) => {
      if (live) setPackages((data as PaymentPackage[] | null) ?? []);
    });
    return () => {
      live = false;
    };
  }, []);

  async function waitForServer(orderId: string) {
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 3000));
      const { data } = await supabase.from("payment_orders").select("status").eq("id", orderId).maybeSingle();
      const outcome = orderOutcome((data as { status?: string } | null)?.status ?? null);
      if (outcome === "done") {
        setMessage({ ok: true, text: "Tokens added." });
        onPaid();
        return;
      }
      if (outcome === "failed") {
        setMessage({ ok: false, text: "The payment did not go through. No tokens were added." });
        return;
      }
      if (outcome === "review") {
        setMessage({ ok: false, text: "RentMate is checking this payment. You'll get a notification." });
        return;
      }
    }
    setMessage({ ok: true, text: "Still confirming the payment. Tokens appear as soon as it is confirmed." });
  }

  async function buy(p: PaymentPackage) {
    if (busy) return;
    setBusy(p.code);
    setMessage(null);
    try {
      const { data } = await supabase.auth.getSession();
      const token = data.session?.access_token;
      if (!token) throw new Error("Please sign in again.");
      const key = (keys.current[p.code] ??= newOrderRequestKey());
      const order: StartedOrder = await startOrder(token, p.code, key);
      const Razorpay = await loadCheckout();
      new Razorpay({
        key: order.key_id,
        order_id: order.razorpay_order_id,
        amount: order.amount_paise,
        currency: order.currency,
        name: "RentMate",
        description: `${order.tokens} tokens (test mode)`,
        handler: () => {
          delete keys.current[p.code];
          setMessage({ ok: true, text: "Payment received. Confirming with the bank…" });
          void waitForServer(order.order_id);
        },
        modal: { ondismiss: () => setBusy(null) },
      }).open();
    } catch (e) {
      setMessage({ ok: false, text: (e as Error).message });
    } finally {
      setBusy(null);
    }
  }

  if (packages === null || packages.length === 0) return null;
  return (
    <div className="buy-tokens">
      <h3>Buy tokens (test mode)</h3>
      <p className="muted small">
        Test accounts only: no real money is charged. Prices include tax as approved by RentMate.
      </p>
      <div className="row-wrap">
        {packages.map((p) => (
          <button key={p.code} className="btn small" disabled={busy !== null} onClick={() => void buy(p)}>
            {p.tokens + p.bonus_tokens} tokens · {priceLabel(p)}
          </button>
        ))}
      </div>
      {message && (
        <p className={message.ok ? "notice" : "error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      )}
    </div>
  );
}
