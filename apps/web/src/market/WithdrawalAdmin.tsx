import { useEffect, useState } from "react";
import { supabase } from "../supabase";
import { WITHDRAWAL_STATUS, rupeesFromPaise } from "../withdrawals";
import { marketError } from "./marketText";

async function rpc<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(fn, args);
  if (error) throw new Error(marketError(error));
  return data as T;
}

interface Row {
  id: string;
  creator_id: string;
  display_name: string | null;
  tokens: number;
  amount_paise: number;
  status: string;
  attempts: number;
  failure_reason: string | null;
  provider_ref: string | null;
  created_at: string;
}

interface Settings {
  sandbox_enabled: boolean;
  live_enabled: boolean;
  provider: string;
  paise_per_token: number | null;
  rate_approval: string | null;
  min_withdrawal_tokens: number;
  hold_days: number;
  max_attempts: number;
}

interface Recon {
  creator_id: string;
  reserved: number;
  held: number;
  paid_out: number;
  paid: number;
  ok: boolean;
}

/**
 * Withdrawals: approve or decline each request (never your own), resolve payouts the provider contradicted, switch the
 * payout sandbox, and (super admins) record the approved token rate. Live payouts are locked off in the database.
 */
export function WithdrawalAdmin() {
  const [rows, setRows] = useState<Row[] | null>(null);
  const [settings, setSettings] = useState<Settings | null>(null);
  const [recon, setRecon] = useState<Recon[] | null>(null);
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [rate, setRate] = useState({ paise: "", approval: "" });
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = async () => {
    try {
      const [r, s, c] = await Promise.all([
        rpc<Row[]>("admin_list_withdrawals", { p_status: null }),
        rpc<Settings[]>("admin_payout_settings"),
        rpc<Recon[]>("admin_withdrawal_reconciliation"),
      ]);
      setRows(r ?? []);
      setSettings(s?.[0] ?? null);
      setRecon(c ?? []);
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

  const note = (id: string) => notes[id] ?? "";
  const unbalanced = recon?.filter((r) => !r.ok) ?? [];
  return (
    <section className="panel" aria-label="Withdrawals">
      {error && (
        <p className="alert error" role="alert">
          {error}
        </p>
      )}
      {notice && <p className="alert">{notice}</p>}

      <h3>Payout settings</h3>
      {settings && (
        <>
          <p>
            Provider: <strong>{settings.provider}</strong> (no money moves). Live payouts:{" "}
            <strong>{settings.live_enabled ? "on" : "locked off"}</strong>. Sandbox:{" "}
            <strong>{settings.sandbox_enabled ? "on" : "off"}</strong>. Rate:{" "}
            <strong>
              {settings.paise_per_token
                ? `1 token = ${rupeesFromPaise(settings.paise_per_token)}`
                : "not set"}
            </strong>
            {settings.rate_approval ? ` (approval: ${settings.rate_approval})` : ""}. Minimum{" "}
            {settings.min_withdrawal_tokens} tokens; earnings on hold for {settings.hold_days} days; up to{" "}
            {settings.max_attempts} attempts.
          </p>
          <div className="row">
            <button
              className="btn small"
              onClick={() =>
                void run("Payout sandbox updated.", () =>
                  rpc("admin_set_payout_sandbox", { p_enabled: !settings.sandbox_enabled }),
                )
              }
            >
              {settings.sandbox_enabled ? "Turn payout sandbox off" : "Turn payout sandbox on"}
            </button>
          </div>
          <div className="row-wrap">
            <label>
              Paise per token
              <input
                type="number"
                min={1}
                value={rate.paise}
                onChange={(e) => setRate({ ...rate, paise: e.target.value })}
              />
            </label>
            <label>
              Business approval reference
              <input
                value={rate.approval}
                maxLength={300}
                onChange={(e) => setRate({ ...rate, approval: e.target.value })}
              />
            </label>
            <button
              className="btn small"
              onClick={() =>
                void run("Rate recorded.", () =>
                  rpc("admin_set_payout_rate", {
                    p_paise_per_token: rate.paise ? Number(rate.paise) : null,
                    p_approval: rate.approval || null,
                  }),
                )
              }
            >
              Record rate (super admin)
            </button>
          </div>
        </>
      )}

      <h3>Reconciliation</h3>
      {recon && unbalanced.length === 0 && (
        <p>All {recon.length} companion accounts match their withdrawals.</p>
      )}
      {unbalanced.length > 0 && (
        <p className="alert error">
          {unbalanced.length} account(s) do not match their withdrawals:{" "}
          {unbalanced.map((r) => `${r.creator_id} (reserved ${r.reserved} vs ${r.held})`).join("; ")}
        </p>
      )}

      <h3>Requests</h3>
      {rows === null && <div className="spinner" aria-hidden="true" />}
      {rows?.length === 0 && <p className="muted">No withdrawals yet.</p>}
      {rows && rows.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Companion</th>
              <th>Amount</th>
              <th>Status</th>
              <th>Note</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((w) => (
              <tr key={w.id}>
                <td>
                  {w.display_name ?? "Deleted account"}
                  <small className="muted"> · {new Date(w.created_at).toLocaleString("en-IN")}</small>
                </td>
                <td>
                  {rupeesFromPaise(w.amount_paise)} <small className="muted">({w.tokens} tokens)</small>
                </td>
                <td>
                  {WITHDRAWAL_STATUS[w.status] ?? w.status}
                  {w.attempts > 0 && <small className="muted"> · attempt {w.attempts}</small>}
                  {w.failure_reason && <small className="muted"> · {w.failure_reason}</small>}
                </td>
                <td>
                  {(w.status === "requested" || w.status === "needs_review") && (
                    <input
                      aria-label="Reason"
                      value={note(w.id)}
                      maxLength={300}
                      onChange={(e) => setNotes({ ...notes, [w.id]: e.target.value })}
                    />
                  )}
                </td>
                <td>
                  {w.status === "requested" && (
                    <>
                      <button
                        className="btn small"
                        onClick={() =>
                          void run("Approved. The payout worker will send it.", () =>
                            rpc("admin_decide_withdrawal", {
                              p_id: w.id,
                              p_approve: true,
                              p_note: note(w.id),
                            }),
                          )
                        }
                      >
                        Approve
                      </button>{" "}
                      <button
                        className="btn small"
                        onClick={() =>
                          void run("Declined; earnings returned.", () =>
                            rpc("admin_decide_withdrawal", {
                              p_id: w.id,
                              p_approve: false,
                              p_note: note(w.id),
                            }),
                          )
                        }
                      >
                        Decline
                      </button>
                    </>
                  )}
                  {w.status === "needs_review" && (
                    <>
                      <button
                        className="btn small"
                        onClick={() =>
                          void run("Marked paid.", () =>
                            rpc("admin_resolve_withdrawal", {
                              p_id: w.id,
                              p_resolution: "paid",
                              p_note: note(w.id),
                            }),
                          )
                        }
                      >
                        Money left
                      </button>{" "}
                      <button
                        className="btn small"
                        onClick={() =>
                          void run("Marked not paid; earnings returned.", () =>
                            rpc("admin_resolve_withdrawal", {
                              p_id: w.id,
                              p_resolution: "released",
                              p_note: note(w.id),
                            }),
                          )
                        }
                      >
                        Not paid
                      </button>
                    </>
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
