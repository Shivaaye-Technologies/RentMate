import { useEffect, useRef, useState, type FormEvent } from "react";
import {
  chatSendErrorMessage,
  contactProblem,
  findSplitContactInfo,
  CONTACT_MESSAGES,
} from "../contactGuard";
import { supabase } from "../supabase";
import {
  CHAT_COLUMNS,
  createChatSync,
  type ChatMessage,
  type ChatSync,
  type ChatSyncState,
} from "./bookingChatHistory";

/** If realtime has not joined by then, the chat loads anyway (and catches up when realtime arrives). */
const REALTIME_FALLBACK_MS = 4000;

/**
 * Booking chat on the website: the same booking_messages rows, history pages, order and catch-up rules as the Android
 * app (createChatSync in bookingChatHistory.ts). Participants only (RLS). Contact details are refused by the database,
 * alone or split across messages; the same rules run here first so the member sees why.
 */
export function BookingChat({ bookingId, me, open }: { bookingId: string; me: string; open: boolean }) {
  const [view, setView] = useState<ChatSyncState | null>(null);
  const [text, setText] = useState("");
  const [sendError, setSendError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const list = useRef<HTMLOListElement>(null);
  const stickToBottom = useRef(true);
  const sync = useRef<ChatSync | null>(null);

  useEffect(() => {
    if (!open) return;
    setView(null);
    stickToBottom.current = true;
    const s = createChatSync({ client: supabase, bookingId, onState: setView });
    sync.current = s;
    // The subscription comes first: the controller loads history only once it is joined (or after the fallback).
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
        (p) => s.insert(p.new as ChatMessage),
      )
      .subscribe((status) => s.status(status));
    const fallback = setTimeout(() => {
      if (!s.state().ready) void s.resume();
    }, REALTIME_FALLBACK_MS);
    const onVisible = () => {
      if (document.visibilityState === "visible") void s.resume();
    };
    const onOnline = () => void s.resume();
    document.addEventListener("visibilitychange", onVisible);
    window.addEventListener("online", onOnline);
    return () => {
      clearTimeout(fallback);
      document.removeEventListener("visibilitychange", onVisible);
      window.removeEventListener("online", onOnline);
      s.dispose();
      sync.current = null;
      void supabase.removeChannel(channel);
    };
  }, [open, bookingId]);

  const msgs = view?.ready || (view?.messages.length ?? 0) > 0 ? (view?.messages ?? []) : null;

  async function loadOlder() {
    const el = list.current;
    const before = el ? el.scrollHeight - el.scrollTop : 0;
    stickToBottom.current = false;
    await sync.current?.loadOlder();
    // Keep the member's place: the view stays on the same message after older ones are added above it.
    requestAnimationFrame(() => {
      if (el) el.scrollTop = el.scrollHeight - before;
    });
  }

  useEffect(() => {
    const el = list.current;
    if (el && stickToBottom.current) el.scrollTop = el.scrollHeight;
  }, [view?.messages]);

  async function send(e: FormEvent) {
    e.preventDefault();
    const body = text.trim();
    if (!body) return;
    const own = (view?.messages ?? []).filter((m) => m.sender_id === me && m.kind === "text");
    // A reply from the other person ends the member's turn (contact guard v8, as the database checks it).
    const others = (view?.messages ?? []).filter((m) => m.sender_id !== me && m.kind === "text");
    const split = findSplitContactInfo(own, body, Date.now(), others);
    const local = contactProblem(body) ?? (split ? CONTACT_MESSAGES[split] : null);
    if (local) return setSendError(local);
    setBusy(true);
    setSendError(null);
    const { data, error: err } = await supabase
      .from("booking_messages")
      .insert({ booking_id: bookingId, body })
      .select(CHAT_COLUMNS)
      .single();
    setBusy(false);
    if (err) return setSendError(chatSendErrorMessage(err));
    setText("");
    stickToBottom.current = true;
    sync.current?.sent(data as unknown as ChatMessage);
  }

  if (!open) return null;
  const error = sendError ?? view?.error ?? null;
  return (
    <section className="booking-chat" aria-label="Booking chat">
      {msgs === null && !view?.error ? <p className="muted">Loading messages…</p> : null}
      {view && !view.live && view.ready ? (
        <p className="muted small" role="status">
          Reconnecting… new messages will appear when the connection is back.
        </p>
      ) : null}
      {msgs && view?.hasMore ? (
        <button
          type="button"
          className="btn ghost small"
          onClick={() => void loadOlder()}
          disabled={view.loadingOlder}
        >
          {view.loadingOlder ? "Loading…" : "Load older messages"}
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
          if (el.scrollTop < 40 && view?.hasMore && !view.loadingOlder) void loadOlder();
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
      {error ? (
        <p className="notice error">
          {error}{" "}
          {view?.error && !sendError ? (
            <button type="button" className="btn ghost small" onClick={() => void sync.current?.resume()}>
              Try again
            </button>
          ) : null}
        </p>
      ) : null}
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
