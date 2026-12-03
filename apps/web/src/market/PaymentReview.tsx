import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { marketError } from "./marketText";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(marketError(error));
  return data as T;
}

interface Resolution {
  id: number;
  order_id: string;
  resolution: string;
  payment_ref: string;
  reconciliation_ref: string;
  evidence: string;
  status: string;
  proposed_by: string;
  tokens_moved: number | null;
}

export const RESOLUTION_LABEL: Record<string, string> = {
  credit_tokens: "Credit the order's tokens (amount difference accepted)",
  reverse_refunded: "Reverse the refunded share of the tokens",
  close_no_tokens: "Close without moving tokens (never credited)",
};

/**
 * Resolve a payment under review (amount mismatch or partial refund). One admin proposes, naming the provider's payment
 * id, a reconciliation reference and the evidence; a different admin approves. The database allows only the order's
 * own tokens to move, at most once; nothing else can be credited or refunded here.
 */
export function PaymentReview({
  orderId,
  paymentId,
  onDone,
}: {
  orderId: string;
  paymentId: string | null;
  onDone: () => void;
}) {
  const [list, setList] = useState<Resolution[]>([]);
  const [form, setForm] = useState({ resolution: "credit_tokens", reconciliation: "", evidence: "" });
  const [note, setNote] = useState("");
  const [error, setError] = useState<string | null>(null);

  const load = async () => {
    try {
      setList((await rpc<Resolution[]>("admin_list_payment_resolutions", { p_order: orderId })) ?? []);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [orderId]);

  async function run(fn: () => Promise<unknown>) {
    setError(null);
    try {
      await fn();
      await load();
      onDone();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const open = list.find((r) => r.status === "proposed");
  return (
    <div className="payment-review">
      {error && (
        <p className="error" role="alert">
          {error}
        </p>
      )}
      {open ? (
        <div>
          <p>
            Proposed: <strong>{RESOLUTION_LABEL[open.resolution] ?? open.resolution}</strong> · reconciliation{" "}
            {open.reconciliation_ref}
          </p>
          <p className="muted small">{open.evidence}</p>
          <input
            aria-label="Decision note"
            placeholder="Decision note"
            value={note}
            maxLength={300}
            onChange={(e) => setNote(e.target.value)}
          />
          <button
            className="btn small"
            onClick={() =>
              void run(() =>
                rpc("admin_decide_payment_resolution", {
                  p_resolution: open.id,
                  p_approve: true,
                  p_note: note,
                }),
              )
            }
          >
            Approve (second admin)
          </button>{" "}
          <button
            className="btn small"
            onClick={() =>
              void run(() =>
                rpc("admin_decide_payment_resolution", {
                  p_resolution: open.id,
                  p_approve: false,
                  p_note: note,
                }),
              )
            }
          >
            Reject
          </button>
        </div>
      ) : (
        <div className="row-wrap">
          <select
            aria-label="Resolution"
            value={form.resolution}
            onChange={(e) => setForm({ ...form, resolution: e.target.value })}
          >
            {Object.entries(RESOLUTION_LABEL).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
          <input
            aria-label="Reconciliation reference"
            placeholder="Reconciliation reference"
            value={form.reconciliation}
            maxLength={120}
            onChange={(e) => setForm({ ...form, reconciliation: e.target.value })}
          />
          <input
            aria-label="Evidence"
            placeholder="Evidence (what the provider's records show)"
            value={form.evidence}
            maxLength={1000}
            onChange={(e) => setForm({ ...form, evidence: e.target.value })}
          />
          <button
            className="btn small"
            disabled={!paymentId}
            onClick={() =>
              void run(() =>
                rpc("admin_propose_payment_resolution", {
                  p_order: orderId,
                  p_resolution: form.resolution,
                  p_payment_ref: paymentId,
                  p_reconciliation_ref: form.reconciliation,
                  p_evidence: form.evidence,
                }),
              )
            }
          >
            Propose
          </button>
        </div>
      )}
    </div>
  );
}
