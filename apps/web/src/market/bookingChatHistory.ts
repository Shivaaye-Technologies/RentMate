/**
 * Booking chat history, shared by the website and the Android app (re-exported from apps/mobile/src/lib/shared.ts).
 * Pure TypeScript with no imports, so it is safe in React Native. Each app keeps its own React state and calls these.
 *
 * Policy (docs/BOOKING_CHAT_HISTORY.md):
 *  - The conversation opens on the NEWEST CHAT_PAGE_SIZE messages, from public.booking_messages_page.
 *  - Older messages load CHAT_PAGE_SIZE at a time when the member scrolls up, until the start of the chat.
 *    Nothing is hidden: every message can be reached, on both apps, in the same order.
 *  - Order is (created_at, id): the database's total order, so equal timestamps never swap, skip or repeat.
 *  - Live inserts, the member's own sends and loaded pages are all merged by id, so a message delivered twice
 *    (realtime and the send response, or a page that overlaps) appears once, wherever it arrives from and in any order.
 */

export const CHAT_PAGE_SIZE = 50;
export const CHAT_PAGE_RPC = "booking_messages_page";
export const CHAT_COLUMNS = "id, booking_id, sender_id, kind, body, created_at";

export type ChatMessage = {
  id: string;
  booking_id?: string;
  sender_id: string | null;
  kind: string;
  body: string;
  created_at: string;
};

export type ChatCursor = { p_before_created_at: string; p_before_id: string };

export type ChatPage = { messages: ChatMessage[]; hasMore: boolean };

/** Minimal client shape (supabase-js satisfies it), so this file needs no import. */
export type ChatRpcClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>;
};

const TS = /^(\d{4}-\d{2}-\d{2})[T ](\d{2}:\d{2}:\d{2})(?:\.(\d{1,9}))?(Z|[+-]\d{2}(?::?\d{2})?)?$/;

/**
 * Timestamp as [whole seconds, microseconds], keeping the microseconds Postgres stores and Date.parse would drop.
 * Accepts PostgREST ("2026-12-03T10:00:00.123456+00:00") and realtime ("2026-12-03 10:00:00.123456+00") forms.
 */
export function timeKey(ts: string): [number, number] {
  const m = TS.exec(ts.trim());
  if (!m) {
    const ms = Date.parse(ts);
    return [Math.floor(ms / 1000), (ms % 1000) * 1000];
  }
  let tz = m[4] ?? "Z";
  if (tz !== "Z")
    tz = tz.length === 3 ? `${tz}:00` : tz.includes(":") ? tz : `${tz.slice(0, 3)}:${tz.slice(3)}`;
  const secs = Date.parse(`${m[1]}T${m[2]}${tz}`) / 1000;
  const micros = Number((m[3] ?? "").padEnd(6, "0").slice(0, 6));
  return [secs, micros];
}

/** Ascending (oldest first), the reverse of the database's newest-first page order. */
export function compareMessages(a: ChatMessage, b: ChatMessage): number {
  const [as, au] = timeKey(a.created_at);
  const [bs, bu] = timeKey(b.created_at);
  if (as !== bs) return as - bs;
  if (au !== bu) return au - bu;
  return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

/** Union by id, oldest first. Idempotent and order-independent, so arrivals can race without duplicates. */
export function mergeMessages(
  current: readonly ChatMessage[],
  incoming: readonly ChatMessage[],
): ChatMessage[] {
  const byId = new Map<string, ChatMessage>();
  for (const m of current) byId.set(m.id, m);
  for (const m of incoming) if (m && typeof m.id === "string" && !byId.has(m.id)) byId.set(m.id, m);
  return [...byId.values()].sort(compareMessages);
}

/** Cursor for the page before the oldest message held; null when nothing is loaded yet. */
export function olderCursor(messages: readonly ChatMessage[]): ChatCursor | null {
  if (!messages.length) return null;
  const oldest = messages.reduce((a, b) => (compareMessages(a, b) <= 0 ? a : b));
  return { p_before_created_at: oldest.created_at, p_before_id: oldest.id };
}

/**
 * Loads one page: the newest when `cursor` is null, otherwise the page just older than it. Asks for one extra row to
 * know whether more history exists, then returns at most CHAT_PAGE_SIZE messages, oldest first.
 */
export async function loadChatPage(
  client: ChatRpcClient,
  bookingId: string,
  cursor: ChatCursor | null,
  pageSize: number = CHAT_PAGE_SIZE,
): Promise<ChatPage> {
  const { data, error } = await client.rpc(CHAT_PAGE_RPC, {
    p_booking: bookingId,
    ...(cursor ?? {}),
    p_limit: Math.min(Math.max(pageSize, 1), 99) + 1,
  });
  if (error) throw Object.assign(new Error(error.message ?? "Couldn't load the chat."), { code: error.code });
  const size = Math.min(Math.max(pageSize, 1), 99);
  const rows = (Array.isArray(data) ? data : []) as ChatMessage[];
  return { messages: mergeMessages([], rows.slice(0, size)), hasMore: rows.length > size };
}
