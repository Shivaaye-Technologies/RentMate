import { useCallback, useEffect, useRef, useState } from "react";
import { supabase } from "../supabase";
import {
  WITHDRAWAL_STATUS,
  canCancelWithdrawal,
  newWithdrawalRequestKey,
  rupeesFromPaise,
  withdrawalAmount,
  withdrawalBlockerText,
  type Withdrawal,
  type WithdrawalStatus,
} from "../withdrawals";
import { marketError } from "./marketText";

/**
 * Withdraw earnings. The database checks eligibility, reserves the earnings, and a second person approves each payout;
 * the payout provider confirms it. Live payouts are locked off (sandbox only).
 */
export function WithdrawalPanel() {
  const [status, setStatus] = useState<WithdrawalStatus | null>(null);
  const [list, setList] = useState<Withdrawal[]>([]);
  const [tokens, setTokens] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef<string | null>(null);

  const load = useCallback(async () => {
    const [s, w] = await Promise.all([
      supabase.rpc("my_withdrawal_status"),
      supabase
        .from("withdrawal_requests")
        .select("id, tokens, amount_paise, status, failure_reason, created_at, paid_at")
        .order("created_at", { ascending: false })
        .limit(20),
    ]);
    setStatus(((Array.isArray(s.data) ? s.data[0] : s.data) as WithdrawalStatus | null) ?? null);
    setList((w.data as Withdrawal[] | null) ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const n = Number(tokens);
  const amount = withdrawalAmount(n, status?.paise_per_token ?? null);
  const blockers = status ? withdrawalBlockerText(status.blockers) : [];

  async function request() {
    if (busy || !Number.isInteger(n) || n <= 0) return;
    setBusy(true);
    setMessage(null);
    key.current ??= newWithdrawalRequestKey();
    const { error } = await supabase.rpc("request_withdrawal", { p_tokens: n, p_idem: key.current });
    setBusy(false);
    if (error) {
      setMessage({ ok: false, text: marketError(error) });
      return;
    }
    key.current = null;
    setTokens("");
    setMessage({ ok: true, text: "Requested. A RentMate admin approves each withdrawal before it is sent." });
    await load();
  }

  async function cancel(id: string) {
    const { error } = await supabase.rpc("cancel_withdrawal", { p_id: id });
    setMessage(error ? { ok: false, text: marketError(error) } : { ok: true, text: "Cancelled." });
    await load();
  }

  return (
    <div className="withdrawals">
      <h3>Withdraw</h3>
      {status && (
        <p>
          You can withdraw up to <strong>{status.withdrawable.toLocaleString("en-IN")}</strong> tokens of
          earnings now
          {status.paise_per_token ? ` (1 token = ${rupeesFromPaise(status.paise_per_token)})` : ""}. Earnings
          from the last few days stay on hold in case a booking is disputed.
        </p>
      )}
      {blockers.length > 0 ? (
        <ul className="muted">
          {blockers.map((b) => (
            <li key={b}>{b}</li>
          ))}
        </ul>
      ) : (
        status && (
          <div className="row-wrap">
            <label>
              Tokens to withdraw (minimum {status.min_tokens})
              <input
                type="number"
                min={status.min_tokens}
                max={status.withdrawable}
                value={tokens}
                onChange={(e) => {
                  setTokens(e.target.value);
                  key.current = null;
                }}
              />
            </label>
            <button className="btn dark small" disabled={busy || !amount} onClick={() => void request()}>
              {amount ? `Withdraw ${amount}` : "Withdraw"}
            </button>
          </div>
        )
      )}
      {message && (
        <p className={message.ok ? "notice" : "error"} role={message.ok ? "status" : "alert"}>
          {message.text}
        </p>
      )}
      {list.length > 0 && (
        <table className="table">
          <thead>
            <tr>
              <th>Requested</th>
              <th>Tokens</th>
              <th>Amount</th>
              <th>Status</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {list.map((w) => (
              <tr key={w.id}>
                <td>{new Date(w.created_at).toLocaleDateString("en-IN")}</td>
                <td>{w.tokens.toLocaleString("en-IN")}</td>
                <td>{rupeesFromPaise(w.amount_paise)}</td>
                <td>
                  {WITHDRAWAL_STATUS[w.status] ?? w.status}
                  {w.failure_reason && <small className="muted"> · {w.failure_reason}</small>}
                </td>
                <td>
                  {canCancelWithdrawal(w) && (
                    <button className="btn small" onClick={() => void cancel(w.id)}>
                      Cancel
                    </button>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
      <p className="muted small">
        Payouts are in testing: no real money is sent yet. Live payouts need RentMate&apos;s payout partner
        and approvals.
      </p>
    </div>
  );
}
