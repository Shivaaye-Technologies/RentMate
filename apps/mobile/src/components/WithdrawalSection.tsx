import { useCallback, useEffect, useRef, useState } from "react";
import { Text, View } from "react-native";
import { bookingErrorMessage } from "../lib/bookings";
import {
  WITHDRAWAL_STATUS,
  canCancelWithdrawal,
  newWithdrawalRequestKey,
  rupeesFromPaise,
  withdrawalAmount,
  withdrawalBlockerText,
  type Withdrawal,
  type WithdrawalStatus,
} from "../lib/shared";
import { supabase } from "../lib/supabase";
import { Body, Button, Field, Notice, usePalette } from "../ui";

/**
 * Withdraw earnings (companions). The database checks eligibility and reserves the earnings; a second person approves
 * each payout and the payout provider confirms it. Live payouts are locked off (sandbox only).
 */
export function WithdrawalSection({ onChanged }: { onChanged?: () => void }) {
  const c = usePalette();
  const [status, setStatus] = useState<WithdrawalStatus | null>(null);
  const [list, setList] = useState<Withdrawal[]>([]);
  const [tokens, setTokens] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const key = useRef<string | null>(null);

  const load = useCallback(async () => {
    if (!supabase) return;
    const [s, w] = await Promise.all([
      supabase.rpc("my_withdrawal_status"),
      supabase
        .from("withdrawal_requests")
        .select("id, tokens, amount_paise, status, failure_reason, created_at, paid_at")
        .order("created_at", { ascending: false })
        .limit(10),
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
    if (!supabase || busy || !amount) return;
    setBusy(true);
    setMessage(null);
    key.current ??= newWithdrawalRequestKey();
    const { error } = await supabase.rpc("request_withdrawal", { p_tokens: n, p_idem: key.current });
    setBusy(false);
    if (error) return setMessage({ ok: false, text: bookingErrorMessage(error) });
    key.current = null;
    setTokens("");
    setMessage({ ok: true, text: "Requested. A RentMate admin approves each withdrawal before it is sent." });
    await load();
    onChanged?.();
  }

  async function cancel(id: string) {
    if (!supabase) return;
    const { error } = await supabase.rpc("cancel_withdrawal", { p_id: id });
    setMessage(error ? { ok: false, text: bookingErrorMessage(error) } : { ok: true, text: "Cancelled." });
    await load();
    onChanged?.();
  }

  return (
    <View style={{ gap: 10 }}>
      {status ? (
        <Body>
          You can withdraw up to {status.withdrawable.toLocaleString("en-IN")} tokens of earnings now. Recent
          earnings stay on hold for a few days.
        </Body>
      ) : null}
      {blockers.map((b) => (
        <Body key={b} muted>
          {b}
        </Body>
      ))}
      {status && blockers.length === 0 ? (
        <>
          <Field
            label={`Tokens to withdraw (minimum ${status.min_tokens})`}
            value={tokens}
            onChangeText={(t) => {
              setTokens(t.replace(/[^0-9]/g, ""));
              key.current = null;
            }}
            keyboardType="number-pad"
          />
          <Button
            label={amount ? `Withdraw ${amount}` : "Withdraw"}
            busy={busy}
            disabled={!amount}
            onPress={() => void request()}
          />
        </>
      ) : null}
      {message ? <Notice kind={message.ok ? "info" : "error"}>{message.text}</Notice> : null}
      {list.map((w) => (
        <View key={w.id} style={{ gap: 4 }}>
          <Text style={{ color: c.text, fontWeight: "600" }}>
            {rupeesFromPaise(w.amount_paise)} · {WITHDRAWAL_STATUS[w.status] ?? w.status}
          </Text>
          <Text style={{ color: c.muted }}>
            {new Date(w.created_at).toLocaleDateString("en-IN")} · {w.tokens} tokens
            {w.failure_reason ? ` · ${w.failure_reason}` : ""}
          </Text>
          {canCancelWithdrawal(w) ? (
            <Button label="Cancel this withdrawal" kind="plain" onPress={() => void cancel(w.id)} />
          ) : null}
        </View>
      ))}
      <Body muted>Payouts are in testing: no real money is sent yet.</Body>
    </View>
  );
}
