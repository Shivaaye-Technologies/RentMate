import { describe, expect, it } from "vitest";
import {
  CHAT_AFTER_RPC,
  CHAT_PAGE_RPC,
  compareMessages,
  createChatSync,
  mergeMessages,
  type ChatMessage,
  type ChatRpcClient,
  type ChatSyncState,
} from "./bookingChatHistory";

/**
 * In-memory booking_messages_page / booking_messages_after with the database's order and cursor rules. Each call
 * reads the table when it is made (like a real query) and its reply can be held, then released in any order, so races
 * are reproduced exactly instead of by timing.
 */
function fakeServer(opts: { withAfter?: boolean } = {}) {
  const rows: ChatMessage[] = [];
  const calls: { fn: string; args: Record<string, unknown> }[] = [];
  const held: { release: () => void; fn: string }[] = [];
  let hold = false;
  let failNext = 0;
  let clock = Date.parse("2026-12-03T10:00:00Z");
  let seq = 0;
  const key = (m: { created_at: string; id: string }) => m as ChatMessage;

  const add = (body: string, at?: number, sender = "a"): ChatMessage => {
    seq += 1;
    clock = at ?? clock + 60_000; // a minute apart, like a real conversation
    const m: ChatMessage = {
      id: `00000000-0000-4000-8000-${String(seq).padStart(12, "0")}`,
      booking_id: "b1",
      sender_id: sender,
      kind: "text",
      body,
      created_at: new Date(clock).toISOString().replace("Z", "000+00:00"),
    };
    rows.push(m);
    return m;
  };

  const query = (fn: string, a: Record<string, unknown>) => {
    const limit = Math.min(Math.max(Number(a.p_limit ?? 50), 1), 100);
    const sorted = rows.filter((m) => m.booking_id === a.p_booking).sort(compareMessages);
    if (fn === CHAT_PAGE_RPC) {
      const c =
        a.p_before_created_at == null
          ? null
          : key({ created_at: String(a.p_before_created_at), id: String(a.p_before_id) });
      return sorted
        .filter((m) => !c || compareMessages(m, c) < 0)
        .reverse()
        .slice(0, limit);
    }
    const c = key({ created_at: String(a.p_after_created_at), id: String(a.p_after_id) });
    return sorted.filter((m) => compareMessages(m, c) > 0).slice(0, limit);
  };

  const client: ChatRpcClient = {
    rpc: (fn, args) => {
      calls.push({ fn, args });
      if (fn === CHAT_AFTER_RPC && opts.withAfter === false)
        return Promise.resolve({
          data: null,
          error: { code: "PGRST202", message: "Could not find the function" },
        });
      if (failNext > 0) {
        failNext -= 1;
        return Promise.resolve({ data: null, error: { code: "08006", message: "connection failure" } });
      }
      const data = query(fn, args); // read now, like a real query
      const reply = { data, error: null };
      if (!hold) return Promise.resolve(reply);
      return new Promise((resolve) => held.push({ fn, release: () => resolve(reply) }));
    },
  };

  return {
    client,
    rows,
    calls,
    add,
    hold: (on = true) => (hold = on),
    failNext: (n: number) => (failNext = n),
    /** Releases held replies; `order` lists indexes into the held queue (default: all, in order). */
    release: async (order?: number[]) => {
      const take = order ? order.map((i) => held[i]) : held.slice();
      for (const h of take) h.release();
      held.splice(0, held.length, ...held.filter((h) => !take.includes(h)));
      await flush();
    },
    heldFns: () => held.map((h) => h.fn),
  };
}

const flush = async () => {
  for (let i = 0; i < 20; i += 1) await Promise.resolve();
};

function setup(opts: { withAfter?: boolean; pageSize?: number; maxCatchUpPages?: number } = {}) {
  const server = fakeServer(opts);
  let last: ChatSyncState | null = null;
  const sync = createChatSync({
    client: server.client,
    bookingId: "b1",
    onState: (s) => (last = s),
    pageSize: opts.pageSize ?? 5,
    maxCatchUpPages: opts.maxCatchUpPages,
  });
  const ids = () => sync.state().messages.map((m) => m.body);
  /** The held list must be a gap-free run of the server's messages, ending at its newest. */
  const expectContiguousTail = () => {
    const truth = server.rows
      .slice()
      .sort(compareMessages)
      .map((m) => m.body);
    const held = ids();
    expect(new Set(held).size).toBe(held.length);
    expect(truth.slice(truth.length - held.length)).toEqual(held);
  };
  return { server, sync, ids, expectContiguousTail, last: () => last };
}

describe("booking chat sync: subscription first, then history", () => {
  it("reads nothing before the subscription is live, then loads the newest page", async () => {
    const { server, sync, ids, expectContiguousTail } = setup();
    for (let i = 1; i <= 12; i += 1) server.add(`m${i}`);
    await flush();
    expect(server.calls).toHaveLength(0);
    sync.status("SUBSCRIBED");
    await flush();
    expect(sync.state()).toMatchObject({ ready: true, live: true, hasMore: true });
    expect(ids()).toEqual(["m8", "m9", "m10", "m11", "m12"]);
    expectContiguousTail();
  });

  it("startup race: a message sent while the first page is in flight appears once, in order", async () => {
    const { server, sync, ids, expectContiguousTail } = setup();
    for (let i = 1; i <= 3; i += 1) server.add(`m${i}`);
    server.hold();
    sync.status("SUBSCRIBED"); // first page read now: m1..m3
    await flush();
    const m4 = server.add("m4");
    sync.insert(m4); // realtime delivers it before the page reply
    sync.insert(m4); // and twice
    await server.release();
    expect(ids()).toEqual(["m1", "m2", "m3", "m4"]);
    expectContiguousTail();
  });

  it("works without realtime: resume() is the fallback and loads the chat", async () => {
    const { server, sync, ids } = setup();
    server.add("m1");
    await sync.resume();
    expect(sync.state()).toMatchObject({ ready: true, live: false });
    expect(ids()).toEqual(["m1"]);
  });
});

describe("booking chat sync: gaps, reconnects and resume", () => {
  it("catches up on messages missed while the subscription was down", async () => {
    const { server, sync, ids, expectContiguousTail } = setup();
    server.add("m1");
    sync.status("SUBSCRIBED");
    await flush();
    sync.status("CHANNEL_ERROR");
    expect(sync.state().live).toBe(false);
    server.add("m2");
    server.add("m3"); // never delivered by realtime
    sync.status("SUBSCRIBED"); // the client rejoined
    await flush();
    expect(ids()).toEqual(["m1", "m2", "m3"]);
    expect(server.calls.at(-1)?.fn).toBe(CHAT_AFTER_RPC);
    expectContiguousTail();
  });

  it("a live message right after a gap does not hide the messages missed before it", async () => {
    const { server, sync, ids, expectContiguousTail } = setup();
    server.add("m1");
    sync.status("SUBSCRIBED");
    await flush();
    sync.status("CLOSED");
    server.add("m2");
    server.add("m3"); // missed
    const m4 = server.add("m4");
    sync.insert(m4); // delivered live after the rejoin, before the catch-up ran
    expect(ids()).toEqual(["m1", "m4"]);
    sync.status("SUBSCRIBED");
    await flush();
    expect(ids()).toEqual(["m1", "m2", "m3", "m4"]);
    expectContiguousTail();
  });

  it("Android foreground / tab visible again: resume() catches up while the socket looked live", async () => {
    const { server, sync, ids } = setup();
    server.add("m1");
    sync.status("SUBSCRIBED");
    await flush();
    server.add("m2"); // the OS paused the app; the event was lost without a status change
    await sync.resume();
    expect(ids()).toEqual(["m1", "m2"]);
  });

  it("finds a message whose transaction committed late (older timestamp than the watermark)", async () => {
    const { server, sync, ids, expectContiguousTail } = setup();
    server.add("m1", Date.parse("2026-12-03T10:00:00Z"));
    server.add("m3", Date.parse("2026-12-03T10:00:30Z"));
    sync.status("SUBSCRIBED");
    await flush();
    sync.status("TIMED_OUT");
    // m2 started before m3 but committed after the page above was read.
    server.add("m2", Date.parse("2026-12-03T10:00:20Z"));
    sync.status("SUBSCRIBED");
    await flush();
    expect(ids()).toEqual(["m1", "m2", "m3"]);
    expectContiguousTail();
  });

  it("pages through a long gap, and reloads the newest page when too far behind (no hole)", async () => {
    const { server, sync, ids, expectContiguousTail } = setup({ pageSize: 5, maxCatchUpPages: 3 });
    server.add("m1");
    sync.status("SUBSCRIBED");
    await flush();
    sync.status("CLOSED");
    for (let i = 2; i <= 12; i += 1) server.add(`m${i}`); // 11 missed: 3 pages
    sync.status("SUBSCRIBED");
    await flush();
    expect(ids()).toHaveLength(12);
    expectContiguousTail();
    sync.status("CLOSED");
    for (let i = 13; i <= 60; i += 1) server.add(`m${i}`); // far more than 3 pages
    sync.status("SUBSCRIBED");
    await flush();
    expect(ids()).toEqual(["m56", "m57", "m58", "m59", "m60"]);
    expect(sync.state().hasMore).toBe(true);
    expectContiguousTail();
    // Older history is still reachable from there, gap-free.
    await sync.loadOlder();
    expect(ids()).toHaveLength(10);
    expectContiguousTail();
  });

  it("falls back to reloading the newest page on a server without the catch-up function", async () => {
    const { server, sync, ids, expectContiguousTail } = setup({ withAfter: false });
    server.add("m1");
    sync.status("SUBSCRIBED");
    await flush();
    sync.status("CLOSED");
    server.add("m2");
    sync.status("SUBSCRIBED");
    await flush();
    expect(ids()).toEqual(["m1", "m2"]);
    expect(sync.state().error).toBeNull();
    expectContiguousTail();
  });

  it("shows an error when loading fails and recovers on the next resume", async () => {
    const { server, sync, ids } = setup();
    server.add("m1");
    server.failNext(1);
    sync.status("SUBSCRIBED");
    await flush();
    expect(sync.state()).toMatchObject({ ready: false, error: expect.stringMatching(/Couldn't load/) });
    await sync.resume();
    expect(sync.state()).toMatchObject({ ready: true, error: null });
    expect(ids()).toEqual(["m1"]);
  });
});

describe("booking chat sync: concurrency and duplicates", () => {
  it("coalesces bursts of reconnects and resumes into at most one extra run", async () => {
    const { server, sync } = setup();
    server.add("m1");
    sync.status("SUBSCRIBED");
    await flush();
    const before = server.calls.length;
    server.hold();
    sync.status("SUBSCRIBED");
    void sync.resume();
    void sync.resume();
    sync.status("SUBSCRIBED");
    await flush();
    expect(server.calls.length - before).toBe(1); // one run in flight, the rest coalesced
    server.hold(false);
    await server.release();
    await flush();
    expect(server.calls.length - before).toBe(2); // exactly one more run
  });

  it("sending, paging older history and reconnecting at once settle into the server's order", async () => {
    const { server, sync, ids, expectContiguousTail } = setup({ pageSize: 5 });
    for (let i = 1; i <= 12; i += 1) server.add(`m${i}`);
    sync.status("SUBSCRIBED");
    await flush();
    server.hold();
    const older = sync.loadOlder(); // held
    sync.status("CLOSED");
    server.add("m13"); // missed
    const mine = server.add("m14", undefined, "me");
    sync.status("SUBSCRIBED"); // catch-up held
    sync.sent(mine); // the send reply arrives first
    sync.insert(mine); // and realtime echoes it
    await flush();
    expect(server.heldFns()).toEqual(["booking_messages_page", CHAT_AFTER_RPC]);
    await server.release([1, 0]); // catch-up replies before the older page
    await older;
    expect(ids()).toEqual(["m3", "m4", "m5", "m6", "m7", "m8", "m9", "m10", "m11", "m12", "m13", "m14"]);
    expectContiguousTail();
  });

  it("drops an older page that was loading when the list was reloaded, so no hole appears", async () => {
    const { server, sync, expectContiguousTail } = setup({ pageSize: 5, maxCatchUpPages: 1 });
    for (let i = 1; i <= 12; i += 1) server.add(`m${i}`);
    sync.status("SUBSCRIBED");
    await flush();
    server.hold();
    const older = sync.loadOlder(); // reads m3..m7, held
    sync.status("CLOSED");
    for (let i = 13; i <= 30; i += 1) server.add(`m${i}`);
    sync.status("SUBSCRIBED"); // catch-up page held
    await flush();
    server.hold(false);
    await server.release([1]); // catch-up: too far behind -> reload newest (not held)
    await flush();
    await server.release(); // the stale older page arrives last
    await older;
    expectContiguousTail();
    expect(sync.state().messages.at(-1)?.body).toBe("m30");
  });

  it("an overlapping catch-up that reaches older history keeps the list gap-free", async () => {
    const { server, sync, expectContiguousTail } = setup({ pageSize: 5 });
    const t0 = Date.parse("2026-12-03T10:00:00Z");
    for (let i = 1; i <= 12; i += 1) server.add(`m${i}`, t0 + i * 1000); // a burst, seconds apart
    sync.status("SUBSCRIBED");
    await flush();
    sync.status("CLOSED");
    server.add("m13", t0 + 13_000);
    sync.status("SUBSCRIBED");
    await flush();
    expectContiguousTail();
    expect(sync.state().messages.at(-1)?.body).toBe("m13");
  });

  it("delivers each message once whatever path it takes", () => {
    const { server, sync, ids } = setup();
    const m = server.add("hello");
    const realtimeCopy = { ...m, created_at: m.created_at.replace("T", " ").replace("+00:00", "+00") };
    sync.sent(m);
    sync.insert(realtimeCopy);
    sync.insert(m);
    expect(ids()).toEqual(["hello"]);
    expect(mergeMessages(sync.state().messages, [m, realtimeCopy])).toHaveLength(1);
  });

  it("stops updating after dispose (screen closed)", async () => {
    const { server, sync, last } = setup();
    server.add("m1");
    server.hold();
    sync.status("SUBSCRIBED");
    await flush();
    sync.dispose();
    await server.release();
    sync.insert(server.add("m2"));
    expect(last()).toMatchObject({ live: true, ready: false });
    expect(sync.state().messages).toEqual([]);
  });
});
