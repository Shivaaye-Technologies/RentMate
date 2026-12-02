import { useRef, useState } from "react";
import { View } from "react-native";
import { bookingErrorMessage } from "../lib/bookings";
import { newGiftRequestKey, type GiftItem } from "../lib/shared";
import { supabase } from "../lib/supabase";
import { Body, Button, Notice } from "../ui";

/**
 * Send a gift to the companion of a booking you share. The gift is paid with your tokens and becomes the companion's
 * earnings (minus commission); the database checks the sandbox, caps, blocks and balance. One request key per chosen
 * gift until it succeeds, so a retry after a dropped connection never charges twice.
 */
export function GiftSheet({ companionId, bookingId }: { companionId: string; bookingId: string }) {
  const [items, setItems] = useState<GiftItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  const pending = useRef<Record<string, string>>({});

  async function open() {
    if (!supabase) return;
    setMessage(null);
    const { data, error } = await supabase.rpc("gift_catalog");
    if (error) return setMessage({ ok: false, text: bookingErrorMessage(error) });
    setItems((data as GiftItem[] | null) ?? []);
  }

  async function send(g: GiftItem) {
    if (!supabase || busy) return;
    setBusy(g.gift_key);
    setMessage(null);
    const key = (pending.current[g.gift_key] ??= newGiftRequestKey());
    const { error } = await supabase.rpc("send_gift", {
      p_gift: g.gift_key,
      p_recipient: companionId,
      p_context_type: "booking",
      p_context_id: bookingId,
      p_idem: key,
    });
    setBusy(null);
    if (error) return setMessage({ ok: false, text: bookingErrorMessage(error) });
    delete pending.current[g.gift_key];
    setMessage({ ok: true, text: `${g.name} sent.` });
  }

  if (items === null) return <Button label="Send a gift" kind="plain" onPress={() => void open()} />;
  return (
    <View style={{ gap: 10 }}>
      <Body muted>
        Gifts are paid with your tokens. Your companion receives them as earnings, minus commission.
      </Body>
      {items.length === 0 ? <Body muted>No gifts are available right now.</Body> : null}
      {items.map((g) => (
        <Button
          key={g.gift_key}
          label={`${g.name} · ${g.token_price} tokens`}
          kind="plain"
          busy={busy === g.gift_key}
          disabled={busy !== null}
          onPress={() => void send(g)}
        />
      ))}
      {message ? <Notice kind={message.ok ? "info" : "error"}>{message.text}</Notice> : null}
    </View>
  );
}
