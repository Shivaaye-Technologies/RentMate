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

// ---------------------------------------------------------------- Catch-up and live sync

export const CHAT_AFTER_RPC = "booking_messages_after";
/** Catch-up starts this far before the watermark, so a message committed late (its time is its transaction's start)
 * is still found. Duplicates from the overlap are merged by id. */
export const CATCH_UP_OVERLAP_MS = 120_000;
/** More than this many catch-up pages means the app was away too long: it reloads the newest page instead. */
export const CATCH_UP_MAX_PAGES = 20;
const MIN_UUID = "00000000-0000-0000-0000-000000000000";

export type ChatAfterCursor = { created_at: string; id: string };

/** Messages strictly newer than `after`, oldest first, from public.booking_messages_after. */
export async function loadNewerPage(
  client: ChatRpcClient,
  bookingId: string,
  after: ChatAfterCursor,
  pageSize: number = CHAT_PAGE_SIZE,
): Promise<ChatPage> {
  const size = Math.min(Math.max(pageSize, 1), 99);
  const { data, error } = await client.rpc(CHAT_AFTER_RPC, {
    p_booking: bookingId,
    p_after_created_at: after.created_at,
    p_after_id: after.id,
    p_limit: size + 1,
  });
  if (error)
    throw Object.assign(new Error(error.message ?? "Couldn't load new messages."), { code: error.code });
  const rows = (Array.isArray(data) ? data : []) as ChatMessage[];
  return { messages: mergeMessages([], rows.slice(0, size)), hasMore: rows.length > size };
}

/** `ts` moved `ms` earlier, as an ISO string (microseconds dropped; the overlap makes that harmless). */
export function shiftEarlier(ts: string, ms: number): string {
  const [secs, micros] = timeKey(ts);
  return new Date(secs * 1000 + Math.floor(micros / 1000) - ms).toISOString();
}

const newest = (rows: readonly ChatMessage[]): ChatMessage | null =>
  rows.reduce<ChatMessage | null>((a, b) => (!a || compareMessages(b, a) > 0 ? b : a), null);
const oldest = (rows: readonly ChatMessage[]): ChatMessage | null =>
  rows.reduce<ChatMessage | null>((a, b) => (!a || compareMessages(b, a) < 0 ? b : a), null);

const isMissingFunction = (e: unknown) => {
  const x = e as { code?: string; message?: string } | null;
  return (
    x?.code === "42883" || x?.code === "PGRST202" || /could not find the function/i.test(x?.message ?? "")
  );
};

export type ChatSyncState = {
  messages: ChatMessage[];
  /** The first page has loaded. */
  ready: boolean;
  /** Older history exists before the oldest message held. */
  hasMore: boolean;
  /** The realtime subscription is joined. */
  live: boolean;
  loadingOlder: boolean;
  error: string | null;
};

export type ChatSync = {
  /** Realtime channel status. SUBSCRIBED (first join and every rejoin) triggers a load or catch-up. */
  status: (status: string) => void;
  /** A realtime INSERT. */
  insert: (row: ChatMessage) => void;
  /** The member's own message, as returned by the insert. */
  sent: (row: ChatMessage) => void;
  /** Foreground, page visible again, back online, or "Try again": load or catch up. */
  resume: () => Promise<void>;
  loadOlder: () => Promise<void>;
  state: () => ChatSyncState;
  dispose: () => void;
};

/**
 * One booking conversation kept complete and in order, the same way on the website and Android. The app wires its
 * realtime channel (status and inserts), its foreground/visibility events and its sends into this; it never decides
 * what to fetch itself.
 *
 * - Nothing is fetched until the channel reports SUBSCRIBED (or the app calls resume(), its fallback when realtime is
 *   unavailable), so the first page is read after live delivery started and nothing falls between the two.
 * - Every later SUBSCRIBED (a rejoin after a drop) and every resume() catches up from the WATERMARK: the newest message
 *   obtained from a server read. Realtime and send results never move it, so a live message that arrives right after a
 *   gap cannot hide the messages missed before it.
 * - Runs are serialised; requests that arrive during a run are coalesced into one more run.
 * - Too far behind (more than CATCH_UP_MAX_PAGES pages), or a server without booking_messages_after: the newest page is
 *   reloaded instead, and older history is paged in again on demand. Older pages that were loading when that happened
 *   are discarded.
 * - CONTIGUITY: the list is always one gap-free run of the conversation. The FLOOR is the oldest message of the run
 *   obtained from server reads. The first load and every reload keep only messages at or after the page's oldest
 *   message (sends and live messages received earlier that are older are dropped and paged in again later); a send or
 *   live message older than the floor is not shown until its page is loaded; older pages are read from the floor,
 *   never from an arbitrary held message.
 */
export function createChatSync(opts: {
  client: ChatRpcClient;
  bookingId: string;
  onState: (s: ChatSyncState) => void;
  pageSize?: number;
  maxCatchUpPages?: number;
  overlapMs?: number;
}): ChatSync {
  const { client, bookingId, onState } = opts;
  const size = opts.pageSize ?? CHAT_PAGE_SIZE;
  const maxPages = opts.maxCatchUpPages ?? CATCH_UP_MAX_PAGES;
  const overlap = opts.overlapMs ?? CATCH_UP_OVERLAP_MS;
  let state: ChatSyncState = {
    messages: [],
    ready: false,
    hasMore: false,
    live: false,
    loadingOlder: false,
    error: null,
  };
  let watermark: ChatMessage | null = null;
  /** Oldest message of the contiguous run read from the server; older pages start here. */
  let floor: ChatMessage | null = null;
  let epoch = 0;
  let running: Promise<void> | null = null;
  let again = false;
  let disposed = false;

  const emit = (patch: Partial<ChatSyncState>) => {
    if (disposed) return;
    state = { ...state, ...patch };
    onState(state);
  };
  /** Rows from a server read that continues the current run (catch-up or an older page). */
  const absorbServer = (rows: readonly ChatMessage[]) => {
    if (disposed || !rows.length) return;
    emit({ messages: mergeMessages(state.messages, rows) });
    const n = newest(rows);
    if (n && (!watermark || compareMessages(n, watermark) > 0)) watermark = n;
    const o = oldest(rows);
    if (o && (!floor || compareMessages(o, floor) < 0)) floor = o;
  };
  /** A send result or live message: shown only if it is not older than the run (else it is paged in later). */
  const absorbOther = (row: ChatMessage) => {
    if (disposed || !row) return;
    if (floor && compareMessages(row, floor) < 0) return;
    emit({ messages: mergeMessages(state.messages, [row]) });
  };

  /**
   * The newest page becomes the run: messages already held that are older than its oldest message are dropped (they
   * cannot be shown to join it), and those at or after it are kept (sent or delivered after the page was read).
   */
  async function loadNewestAsRun() {
    const page = await loadChatPage(client, bookingId, null, size);
    if (disposed) return;
    epoch += 1;
    const bottom = oldest(page.messages);
    const kept = bottom ? state.messages.filter((m) => compareMessages(m, bottom) >= 0) : state.messages;
    floor = bottom;
    watermark = newest(page.messages) ?? watermark;
    emit({ messages: mergeMessages(page.messages, kept), hasMore: page.hasMore, ready: true });
  }
  const reloadNewest = loadNewestAsRun;

  async function syncOnce() {
    if (!state.ready || !watermark) return loadNewestAsRun();
    let cursor: ChatAfterCursor = { created_at: shiftEarlier(watermark.created_at, overlap), id: MIN_UUID };
    for (let i = 0; ; i += 1) {
      let page: ChatPage;
      try {
        page = await loadNewerPage(client, bookingId, cursor, size);
      } catch (e) {
        if (isMissingFunction(e)) return reloadNewest();
        throw e;
      }
      if (disposed) return;
      absorbServer(page.messages);
      if (!page.hasMore) return;
      if (i + 1 >= maxPages) return reloadNewest();
      const last = page.messages[page.messages.length - 1];
      cursor = { created_at: last.created_at, id: last.id };
    }
  }

  function sync(): Promise<void> {
    if (disposed) return Promise.resolve();
    if (running) {
      again = true;
      return running;
    }
    running = (async () => {
      try {
        do {
          again = false;
          await syncOnce();
          if (!disposed && state.error) emit({ error: null });
        } while (again && !disposed);
      } catch {
        emit({ error: "Couldn't load the chat. Check your connection and try again." });
      } finally {
        running = null;
      }
    })();
    return running;
  }

  return {
    status(s) {
      if (s === "SUBSCRIBED") {
        emit({ live: true });
        void sync();
      } else if (s === "CHANNEL_ERROR" || s === "TIMED_OUT" || s === "CLOSED") {
        emit({ live: false });
      }
    },
    insert: (row) => absorbOther(row),
    sent: (row) => absorbOther(row),
    resume: () => sync(),
    async loadOlder() {
      if (!state.ready || !state.hasMore || state.loadingOlder || disposed) return;
      if (!floor) return emit({ hasMore: false });
      const startedIn = epoch;
      const from = floor;
      emit({ loadingOlder: true });
      try {
        // Older history continues from the run's oldest server-read message, never from a stray held message.
        const page = await loadChatPage(
          client,
          bookingId,
          { p_before_created_at: from.created_at, p_before_id: from.id },
          size,
        );
        // A reload happened meanwhile: this page may not join the new list, so it is dropped.
        if (disposed || startedIn !== epoch) return;
        absorbServer(page.messages);
        emit({ hasMore: page.hasMore });
      } catch {
        emit({ error: "Couldn't load older messages. Try again." });
      } finally {
        emit({ loadingOlder: false });
      }
    },
    state: () => state,
    dispose() {
      disposed = true;
    },
  };
}
