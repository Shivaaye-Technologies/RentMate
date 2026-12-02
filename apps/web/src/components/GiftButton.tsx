import { useEffect, useRef, useState } from "react";
import { newGiftRequestKey, type GiftContext, type GiftItem } from "../gifts";
import { marketError } from "../market/marketText";
import { supabase } from "../supabase";
import { Icon } from "./Icon";

/**
 * "Send a gift" for an approved companion in a shared booking, call or match chat. Hidden unless the person is an
 * approved companion; every rule (sandbox, caps, blocks, balance) is checked again by the database.
 */
export function GiftButton({
  recipientId,
  name,
  contextType,
  contextId,
}: {
  recipientId: string;
  name: string;
  contextType: GiftContext;
  contextId: string;
}) {
  const [visible, setVisible] = useState(false);
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState<GiftItem[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [message, setMessage] = useState<{ ok: boolean; text: string } | null>(null);
  // One request key per chosen gift until it succeeds, so a retry never charges twice.
  const pending = useRef<Record<string, string>>({});

  useEffect(() => {
    let live = true;
    void supabase.rpc("companions_bookable", { p_ids: [recipientId] }).then(({ data }) => {
      if (live) setVisible(Array.isArray(data) && data.length > 0);
    });
    return () => {
      live = false;
    };
  }, [recipientId]);

  async function toggle() {
    setOpen(!open);
    setMessage(null);
    if (!items) {
      const { data, error } = await supabase.rpc("gift_catalog");
      if (error) setMessage({ ok: false, text: marketError(error) });
      setItems((data as GiftItem[] | null) ?? []);
    }
  }

  async function send(g: GiftItem) {
    if (busy) return;
    setBusy(g.gift_key);
    setMessage(null);
    const key = (pending.current[g.gift_key] ??= newGiftRequestKey());
    const { error } = await supabase.rpc("send_gift", {
      p_gift: g.gift_key,
      p_recipient: recipientId,
      p_context_type: contextType,
      p_context_id: contextId,
      p_idem: key,
    });
    setBusy(null);
    if (error) {
      setMessage({ ok: false, text: marketError(error) });
      return;
    }
    delete pending.current[g.gift_key];
    setMessage({ ok: true, text: `${g.name} sent to ${name}.` });
  }

  if (!visible) return null;
  return (
    <div className="gift-wrap">
      <button
        className="icon-btn"
        aria-label={`Send ${name} a gift`}
        aria-expanded={open}
        onClick={() => void toggle()}
      >
        <Icon name="sparkle" />
      </button>
      {open && (
        <div className="gift-panel panel" role="dialog" aria-label="Send a gift">
          <p className="muted small">
            Gifts are paid with your tokens. {name} receives them as earnings, minus RentMate&apos;s
            commission.
          </p>
          {items === null && <div className="spinner" aria-hidden="true" />}
          {items?.length === 0 && <p className="muted">No gifts are available right now.</p>}
          <ul className="gift-list">
            {items?.map((g) => (
              <li key={g.gift_key}>
                <button className="btn small" disabled={busy !== null} onClick={() => void send(g)}>
                  {g.name} · {g.token_price} tokens
                </button>
              </li>
            ))}
          </ul>
          {message && (
            <p className={message.ok ? "notice" : "error"} role={message.ok ? "status" : "alert"}>
              {message.text}
            </p>
          )}
        </div>
      )}
    </div>
  );
}
