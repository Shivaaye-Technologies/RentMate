import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import {
  chatSendErrorMessage,
  contactProblem,
  findSplitContactInfo,
  CONTACT_MESSAGES,
} from "../contactGuard";
import { supabase } from "../supabase";
import {
  CHAT_COLUMNS,
  loadChatPage,
  mergeMessages,
  olderCursor,
  type ChatMessage,
} from "./bookingChatHistory";

/**
 * Booking chat on the website: the same booking_messages rows, history pages and order as the Android app
 * (bookingChatHistory.ts). Participants only (RLS). Contact details are refused by the database, alone or split across
 * messages; the same rules run here first so the member sees why.
 */
export function BookingChat({ bookingId, me, open }: { bookingId: string; me: string; open: boolean }) {
  const [msgs, setMsgs] = useState<ChatMessage[] | null>(null);
  const [hasMore, setHasMore] = useState(false);
  const [loadingOlder, setLoadingOlder] = useState(false);
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);
  const current = useRef(bookingId);
  current.current = bookingId;

  const merge = useCallback(
    (incoming: ChatMessage[]) => setMsgs((m) => mergeMessages(m ?? [], incoming)),
    [],
  );

  useEffect(() => {
    if (!open) return;
    setMsgs(null);
    setHasMore(false);
    // Subscribe before loading, so a message sent meanwhile is not missed; merging by id removes any overlap.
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
        (p) => merge([p.new as ChatMessage]),
      )
      .subscribe();
    void loadChatPage(supabase, bookingId, null)
      .then((page) => {
        if (current.current !== bookingId) return;
        stickToBottom.current = true;
        merge(page.messages);
        setHasMore(page.hasMore);
        setError(null);
      })
      .catch(() => {
        setMsgs((m) => m ?? []);
        setError("Couldn't load the booking chat. Try again.");
      });
    return () => {
      void supabase.removeChannel(channel);
    };
  }, [open, bookingId, merge]);

  async function loadOlder() {
    if (loadingOlder || !hasMore || !msgs) return;
    const el = list.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    setLoadingOlder(true);
    try {
      const page = await loadChatPage(supabase, bookingId, olderCursor(msgs));
      if (current.current !== bookingId) return;
      stickToBottom.current = false;
      merge(page.messages);
      setHasMore(page.hasMore);
      // Keep the member's place: the view stays on the same message after older ones are added above it.
      requestAnimationFrame(() => {
        if (el) el.scrollTop = el.scrollHeight - before;
      });
    } catch {
      setError("Couldn't load older messages. Try again.");
    } finally {
      setLoadingOlder(false);
    }
  }

  useEffect(() => {
    const el = list.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [msgs]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    const own = (msgs ?? []).filter((m) => m.sender_id === me && m.kind === "text");
    const split = findSplitContactInfo(own, body);
    const local = contactProblem(body) ?? (split ? CONTACT_MESSAGES[split] : null);
    if (local) return setError(local);
    setBusy(true);
    setError(null);
    const { data, error: err } = await supabase
      .from("booking_messages")
      .insert({ booking_id: bookingId, body })
      .select(CHAT_COLUMNS)
      .single();
    setBusy(false);
    if (err) return setError(chatSendErrorMessage(err));
    setText("");
    stickToBottom.current = true;
    merge([data as unknown as ChatMessage]);
  }

  if (!open) return null;
  return (
    <section className="booking-chat" aria-label="Booking chat">
      {msgs === null ? <p className="muted">Loading messages…</p> : null}
      {msgs && hasMore ? (
        <button
          type="button"
          className="btn ghost small"
          onClick={() => void loadOlder()}
          disabled={loadingOlder}
        >
          {loadingOlder ? "Loading…" : "Load older messages"}
        </button>
      ) : null}
      {msgs && msgs.length === 0 ? (
        <p className="muted">No messages yet. Agree details here; never share numbers.</p>
      ) : null}
      <ol
        className="booking-chat-list"
        ref={list}
        onScroll={(e) => {
          const el = e.currentTarget;
          stickToBottom.current = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
          if (el.scrollTop < 40) void loadOlder();
        }}
      >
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
