import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { CONTACT_BLOCKED_MESSAGE, findContactInfo } from "../contactGuard";
import { supabase } from "../supabase";

type Msg = { id: string; sender_id: string | null; kind: string; body: string; created_at: string };

/**
 * Booking chat on the website: the same booking_messages rows the Android app reads and writes. Participants only
 * (RLS); contact details are refused by the database, and checked here first so the member sees why.
 */
export function BookingChat({ bookingId, me, open }: { bookingId: string; me: string; open: boolean }) {
  const [msgs, setMsgs] = useState<Msg[] | null>(null);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const end = useRef<HTMLDivElement>(null);

  const load = useCallback(async () => {
    const { data, error: e } = await supabase
      .from("booking_messages")
      .select("id, sender_id, kind, body, created_at")
      .eq("booking_id", bookingId)
      .order("created_at", { ascending: true })
      .limit(300);
    if (e) {
      setError("Couldn't load the booking chat. Try again.");
      setMsgs((m) => m ?? []);
      return;
    }
    setError(null);
    setMsgs((data as Msg[] | null) ?? []);
  }, [bookingId]);

  useEffect(() => {
    if (!open) return;
    void load();
    const channel = supabase
      .channel(`booking-chat-${bookingId}`)
      .on(
        "postgres_changes",
        {
          event: "INSERT",
          schema: "public",
          table: "booking_messages",
          filter: `booking_id=eq.${bookingId}`,
        },
        (p) => {
          const m = p.new as Msg;
          setMsgs((list) => (list && !list.some((x) => x.id === m.id) ? [...list, m] : list));
        },
      )
      .subscribe();
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [open, bookingId, load]);

  useEffect(() => {
    end.current?.scrollIntoView?.({ block: "nearest" });
  }, [msgs]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    if (findContactInfo(body)) return setError(CONTACT_BLOCKED_MESSAGE);
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("booking_messages")
      .insert({ booking_id: bookingId, body })
      .select("id, sender_id, kind, body, created_at")
      .single();
    setBusy(false);
    if (err) return setError(err.code === "23514" ? CONTACT_BLOCKED_MESSAGE : "Message not sent. Try again.");
    setText("");
    setMsgs((m) => (m && !m.some((x) => x.id === (data as Msg).id) ? [...m, data as Msg] : m));
  }

  if (!open) return null;
  return (
    <section className="booking-chat" aria-label="Booking chat">
      {msgs === null ? <p className="muted">Loading messages…</p> : null}
      {msgs && msgs.length === 0 ? (
        <p className="muted">No messages yet. Agree details here; never share numbers.</p>
      ) : null}
      <ol className="booking-chat-list">
        {(msgs ?? []).map((m) => (
          <li key={m.id} className={m.kind === "system" ? "sys" : m.sender_id === me ? "mine" : "theirs"}>
            <span>{m.body}</span>
            <time className="muted small" dateTime={m.created_at}>
              {new Date(m.created_at).toLocaleString("en-IN", {
                hour: "2-digit",
                minute: "2-digit",
                day: "numeric",
                month: "short",
              })}
            </time>
          </li>
        ))}
      </ol>
      <div ref={end} />
      {error ? <p className="notice error">{error}</p> : null}
      <form className="booking-chat-form" onSubmit={send}>
        <input
          aria-label="Message"
          placeholder="Message (no numbers, links or social handles)"
          value={text}
          maxLength={1000}
          onChange={(e) => setText(e.target.value)}
        />
        <button className="btn" disabled={busy || !text.trim()}>
          {busy ? "Sending…" : "Send"}
        </button>
      </form>
    </section>
  );
}
