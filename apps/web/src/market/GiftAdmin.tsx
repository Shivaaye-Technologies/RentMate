import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { marketError } from "./marketText";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(marketError(error));
  return data as T;
}

interface Version {
  id: number;
  gift_key: string;
  name: string;
  token_price: number;
  commission_pct: number;
  active: boolean;
  effective_from: string;
  reason: string;
  status: string;
  proposed_by: string;
}

interface Recon {
  check_name: string;
  subject: string;
  expected: number;
  actual: number;
  ok: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Gifts and ledgers. Admins propose catalogue prices and a second admin approves them; admins switch the gift sandbox
 * and refund a gift (once, with a reason); moderators read the ledger reconciliation. Live gifts stay locked off.
 */
export function GiftAdmin() {
  const [versions, setVersions] = useState<Version[] | null>(null);
  const [recon, setRecon] = useState<Recon[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [draft, setDraft] = useState({
    key: "",
    name: "",
    price: 100,
    commission: 20,
    active: true,
    reason: "",
  });
  const [reverse, setReverse] = useState({ id: "", note: "" });

  const load = async () => {
    try {
      const [v, r] = await Promise.all([
        rpc<Version[]>("admin_list_gift_versions"),
        rpc<Recon[]>("admin_ledger_reconciliation"),
      ]);
      setVersions(v ?? []);
      setRecon(r ?? []);
    } catch (e) {
      setError((e as Error).message);
    }
  };
  useEffect(() => {
    void load();
  }, []);

  async function run(label: string, fn: () => Promise<unknown>) {
    setError(null);
    setNotice(null);
    try {
      await fn();
      setNotice(label);
      await load();
    } catch (e) {
      setError((e as Error).message);
    }
  }

  const failing = recon?.filter((r) => !r.ok) ?? [];
  return (
    <section className="panel" aria-label="Gifts and ledgers">
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="alert">{notice}</p>}

      <h3>Ledger reconciliation</h3>
      {recon === null ? (
        <div className="spinner" aria-hidden="true" />
      ) : failing.length === 0 ? (
        <p>All {recon.length} checks balance (companion earnings, platform revenue, gift debits).</p>
      ) : (
        <table className="table">
          <thead>
            <tr>
              <th>Check</th>
              <th>Subject</th>
              <th>Expected</th>
              <th>Actual</th>
            </tr>
          </thead>
          <tbody>
            {failing.map((r) => (
              <tr key={`${r.check_name}-${r.subject}`}>
                <td>{r.check_name}</td>
                <td>{r.subject}</td>
                <td>{r.expected}</td>
                <td>{r.actual}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}

      <h3>Gift sandbox</h3>
      <p className="muted small">
        Gifts work only between test accounts while the sandbox is on. Live gifts are locked off until the
        legal, tax and store approvals (F-10, F-24).
      </p>
      <div className="row">
        <button
          className="btn small"
          onClick={() =>
            void run("Gift sandbox on.", () => rpc("admin_set_gift_sandbox", { p_enabled: true }))
          }
        >
          Turn gift sandbox on
        </button>
        <button
          className="btn small"
          onClick={() =>
            void run("Gift sandbox off.", () => rpc("admin_set_gift_sandbox", { p_enabled: false }))
          }
        >
          Turn gift sandbox off
        </button>
      </div>

      <h3>Catalogue</h3>
      <table className="table">
        <thead>
          <tr>
            <th>Gift</th>
            <th>Price</th>
            <th>Commission</th>
            <th>From</th>
            <th>Status</th>
            <th />
          </tr>
        </thead>
        <tbody>
          {versions?.map((v) => (
            <tr key={v.id}>
              <td>
                {v.name} <small className="muted">({v.gift_key})</small>
                {!v.active && " · withdrawn"}
              </td>
              <td>{v.token_price} tokens</td>
              <td>{v.commission_pct}%</td>
              <td>{new Date(v.effective_from).toLocaleString("en-IN")}</td>
              <td>{v.status}</td>
              <td>
                {v.status === "proposed" && (
                  <>
                    <button
                      className="btn small"
                      onClick={() =>
                        void run("Approved.", () =>
                          rpc("admin_decide_gift", {
                            p_version: v.id,
                            p_approve: true,
                            p_note: "Approved in admin",
                          }),
                        )
                      }
                    >
                      Approve
                    </button>{" "}
                    <button
                      className="btn small"
                      onClick={() =>
                        void run("Rejected.", () =>
                          rpc("admin_decide_gift", {
                            p_version: v.id,
                            p_approve: false,
                            p_note: "Rejected in admin",
                          }),
                        )
                      }
                    >
                      Reject
                    </button>
                  </>
                )}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="muted small">A second admin must approve each change. Approved prices never change.</p>

      <h4>Propose a gift or a price change</h4>
      <div className="row-wrap">
        <input
          aria-label="Gift key"
          placeholder="key (e.g. rose)"
          value={draft.key}
          onChange={(e) => setDraft({ ...draft, key: e.target.value })}
        />
        <input
          aria-label="Gift name"
          placeholder="Name"
          value={draft.name}
          onChange={(e) => setDraft({ ...draft, name: e.target.value })}
        />
        <label>
          Price (tokens)
          <input
            type="number"
            min={1}
            value={draft.price}
            onChange={(e) => setDraft({ ...draft, price: Number(e.target.value) })}
          />
        </label>
        <label>
          Commission %
          <input
            type="number"
            min={0}
            max={50}
            value={draft.commission}
            onChange={(e) => setDraft({ ...draft, commission: Number(e.target.value) })}
          />
        </label>
        <label>
          <input
            type="checkbox"
            checked={draft.active}
            onChange={(e) => setDraft({ ...draft, active: e.target.checked })}
          />{" "}
          Offered
        </label>
      </div>
      <label>
        Reason
        <input
          value={draft.reason}
          maxLength={300}
          onChange={(e) => setDraft({ ...draft, reason: e.target.value })}
        />
      </label>
      <button
        className="btn small"
        onClick={() =>
          void run("Proposed. A second admin must approve it.", () =>
            rpc("admin_propose_gift", {
              p_key: draft.key.trim(),
              p_name: draft.name,
              p_price: draft.price,
              p_commission: draft.commission,
              p_active: draft.active,
              p_effective_from: null,
              p_reason: draft.reason,
            }),
          )
        }
      >
        Propose
      </button>

      <h4>Refund a gift</h4>
      <div className="row-wrap">
        <input
          aria-label="Gift ID"
          placeholder="Gift ID"
          value={reverse.id}
          onChange={(e) => setReverse({ ...reverse, id: e.target.value })}
        />
        <input
          aria-label="Reason"
          placeholder="Reason"
          value={reverse.note}
          maxLength={300}
          onChange={(e) => setReverse({ ...reverse, note: e.target.value })}
        />
        <button
          className="btn small danger"
          disabled={!UUID.test(reverse.id.trim())}
          onClick={() =>
            void run("Gift refunded and earnings reversed.", () =>
              rpc("admin_reverse_gift", { p_gift: reverse.id.trim(), p_note: reverse.note }),
            )
          }
        >
          Refund gift
        </button>
      </div>
    </section>
  );
}
