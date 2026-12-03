import { useEffect, useState } from "react";
import { rupeesFromPaise } from "../withdrawals";
import { supabase } from "../supabase";
import { marketError } from "./marketText";
import { PaymentReview } from "./PaymentReview";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(marketError(error));
  return data as T;
}

interface Order {
  id: string;
  user_id: string;
  package_code: string;
  tokens: number;
  total_paise: number;
  status: string;
  payment_id: string | null;
  note: string | null;
  created_at: string;
}

interface Recon {
  order_id: string;
  ok: boolean;
}

/**
 * Web token orders (Razorpay test mode): the sandbox switch, recent orders, and the check that every order credited
 * and reversed exactly what it should. Live payments are locked off in the database.
 */
export function PaymentOrdersAdmin() {
  const [orders, setOrders] = useState<Order[] | null>(null);
  const [recon, setRecon] = useState<Recon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const [o, r] = await Promise.all([
        rpc<Order[]>("admin_list_payment_orders", { p_status: null }),
        rpc<Recon[]>("admin_payment_reconciliation"),
      ]);
      setOrders(o ?? []);
      setRecon(r ?? []);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  async function sandbox(on: boolean) {
    setError(null);
    try {
      await rpc("admin_set_payment_sandbox", { p_enabled: on });
      setNotice(on ? "Test purchases on (test accounts only)." : "Test purchases off.");
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const bad = recon?.filter((r) => !r.ok) ?? [];
  return (
    <section className="panel" aria-label="Web token orders">
      <h3>Web token orders (Razorpay test mode)</h3>
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="alert">{notice}</p>}
      <div className="row">
        <button className="btn small" onClick={() => void sandbox(true)}>
          Turn test purchases on
        </button>
        <button className="btn small" onClick={() => void sandbox(false)}>
          Turn test purchases off
        </button>
      </div>
      {recon &&
        (bad.length === 0 ? (
          <p>All {recon.length} orders reconcile with the token ledger.</p>
        ) : (
          <p className="alert error">
            {bad.length} order(s) do not reconcile: {bad.map((b) => b.order_id).join(", ")}
          </p>
        ))}
      {orders && orders.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Created</th>
              <th>Package</th>
              <th>Amount</th>
              <th>Status</th>
            </tr>
          </thead>
          <tbody>
            {orders.map((o) => (
              <tr key={o.id}>
                <td>{new Date(o.created_at).toLocaleString("en-IN")}</td>
                <td>
                  {o.package_code} · {o.tokens} tokens
                </td>
                <td>{rupeesFromPaise(o.total_paise)}</td>
                <td>
                  {o.status}
                  {o.note && <small className="muted"> · {o.note}</small>}
                  {o.status === "needs_review" && (
                    <PaymentReview orderId={o.id} paymentId={o.payment_id} onDone={() => void load()} />
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </section>
  );
}
