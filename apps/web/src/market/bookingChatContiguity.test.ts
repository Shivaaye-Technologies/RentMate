import { describe, expect, it } from "vitest";
import {
  CHAT_PAGE_RPC,
  compareMessages,
  createChatSync,
  type ChatMessage,
  type ChatRpcClient,
} from "./bookingChatHistory";

/**
 * The second independent review of deabf0e found that a first load could merge the newest page with messages already
 * held from sends or realtime and leave a permanent gap. These tests pin the fix: the list is always one gap-free run
 * of the conversation, and scrolling to the top always reaches every message.
 */

type World = ReturnType<typeof world>;

/** In-memory booking_messages_page / booking_messages_after with the database's order and cursor rules. */
function world(
  opts: { pageSize?: number; maxCatchUpPages?: number; hold?: boolean; seedClock?: () => number } = {},
) {
  const rows: ChatMessage[] = [];
  const held: (() => void)[] = [];
  let n = 0;
  let clock = Date.UTC(2026, 11, 3, 10);
  const add = (gapMs?: number, idPrefix = "000000"): ChatMessage => {
    n += 1;
    clock += gapMs ?? 60_000;
    const m: ChatMessage = {
      id: `00000000-0000-4000-8000-${idPrefix}${String(n).padStart(6, "0")}`,
      booking_id: "b1",
      sender_id: "a",
      kind: "text",
      body: `m${n}`,
      created_at: new Date(clock).toISOString(),
    };
    rows.push(m);
    return m;
  };
  const client: ChatRpcClient = {
    rpc: (fn, a) => {
      const s = rows.slice().sort(compareMessages);
      const limit = Math.min(Math.max(Number(a.p_limit ?? 50), 1), 100);
      let data: ChatMessage[];
      if (fn === CHAT_PAGE_RPC) {
        const c =
          a.p_before_created_at == null
            ? null
            : ({ id: String(a.p_before_id), created_at: String(a.p_before_created_at) } as ChatMessage);
        data = s
          .filter((m) => !c || compareMessages(m, c) < 0)
          .reverse()
          .slice(0, limit);
      } else {
        const c = { id: String(a.p_after_id), created_at: String(a.p_after_created_at) } as ChatMessage;
        data = s.filter((m) => compareMessages(m, c) > 0).slice(0, limit);
      }
      const reply = { data, error: null };
      if (!opts.hold) return Promise.resolve(reply);
      return new Promise((resolve) => held.push(() => resolve(reply)));
    },
  };
  const sync = createChatSync({
    client,
    bookingId: "b1",
    onState: () => {},
    pageSize: opts.pageSize ?? 50,
    maxCatchUpPages: opts.maxCatchUpPages,
  });
  return { rows, held, add, sync };
}

const truthIds = (w: World) =>
  w.rows
    .slice()
    .sort(compareMessages)
    .map((m) => m.id);
const heldIds = (w: World) => w.sync.state().messages.map((m) => m.id);

/** The held list is one gap-free run that ends at the newest message, with no duplicates. */
function expectGapFreeTail(w: World) {
  const truth = truthIds(w);
  const got = heldIds(w);
  expect(new Set(got).size).toBe(got.length);
  expect(got).toEqual(truth.slice(truth.length - got.length));
}

async function scrollToTop(w: World) {
  for (let i = 0; i < 1000 && w.sync.state().hasMore; i += 1) await w.sync.loadOlder();
}

describe("chat history stays contiguous (second review, finding 1)", () => {
  it("reproduction A: a send while loading, then 60 messages, page size 50: every message is reachable", async () => {
    const w = world({ pageSize: 50 });
    w.add();
    w.sync.sent(w.add()); // m2, sent before the first page arrives
    for (let i = 0; i < 60; i += 1) w.add();
    w.sync.status("SUBSCRIBED");
    await w.sync.resume();
    expectGapFreeTail(w);
    expect(heldIds(w)).toHaveLength(50);
    await scrollToTop(w);
    expect(heldIds(w)).toEqual(truthIds(w));
    expect(heldIds(w)).toHaveLength(62);
  });

  it("reproduction B: empty chat, own send, drop, 60 missed messages, reconnect: every message is reachable", async () => {
    const w = world({ pageSize: 50 });
    w.sync.status("SUBSCRIBED");
    await w.sync.resume();
    w.sync.sent(w.add());
    w.sync.status("CLOSED");
    for (let i = 0; i < 60; i += 1) w.add();
    w.sync.status("SUBSCRIBED");
    await w.sync.resume();
    expectGapFreeTail(w);
    await scrollToTop(w);
    expect(heldIds(w)).toEqual(truthIds(w));
    expect(heldIds(w)).toHaveLength(61);
  });

  it("a live message older than the loaded run is not shown until its page is loaded", async () => {
    const w = world({ pageSize: 5 });
    for (let i = 0; i < 12; i += 1) w.add();
    await w.sync.resume(); // m8..m12
    const old = w.rows[2]; // m3, e.g. a late or duplicated delivery
    w.sync.insert(old);
    expectGapFreeTail(w);
    expect(heldIds(w)).not.toContain(old.id);
    await scrollToTop(w);
    expect(heldIds(w)).toEqual(truthIds(w));
  });

  it("older pages continue from the oldest server-read message, not from a stray held one", async () => {
    const w = world({ pageSize: 5 });
    w.add();
    w.sync.sent(w.add()); // m2 held before loading
    for (let i = 0; i < 20; i += 1) w.add();
    await w.sync.resume();
    await w.sync.loadOlder();
    expectGapFreeTail(w);
    expect(heldIds(w)).toHaveLength(10); // m13..m22, not m2 + a jump
  });

  it("a send that happens after the first page keeps its place", async () => {
    const w = world({ pageSize: 5 });
    for (let i = 0; i < 8; i += 1) w.add();
    await w.sync.resume();
    w.sync.sent(w.add());
    expectGapFreeTail(w);
    expect(w.sync.state().messages.at(-1)?.body).toBe("m9");
  });
});

/** Small deterministic PRNG (LCG) so every run of the suite checks the same cases. */
function prng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (Math.imul(s, 1103515245) + 12345) >>> 0;
    return s / 0x100000000;
  };
}
const flush = async () => {
  for (let i = 0; i < 30; i += 1) await Promise.resolve();
};

describe("randomised interleavings (2,000 cases, zero gaps required)", () => {
  it("sends, live delivery (lost or duplicated), drops, rejoins, resumes, older pages and out-of-order replies", async () => {
    const CASES = 2000;
    const failures: string[] = [];
    for (let run = 0; run < CASES; run += 1) {
      const rnd = prng(run + 1);
      const pick = <T>(a: T[]) => a[Math.floor(rnd() * a.length)];
      const w = world({
        pageSize: 1 + Math.floor(rnd() * 5),
        maxCatchUpPages: 1 + Math.floor(rnd() * 4),
        hold: true,
      });
      const add = () =>
        w.add(Math.floor(rnd() * 3) * 20_000, String(Math.floor(rnd() * 1e6)).padStart(6, "0"));
      for (let i = 0, k = Math.floor(rnd() * 5); i < k; i += 1) add();
      let live = false;
      const ops = 10 + Math.floor(rnd() * 50);
      for (let i = 0; i < ops; i += 1) {
        const op = pick([
          "msg",
          "msg",
          "msg",
          "drop",
          "join",
          "resume",
          "older",
          "send",
          "release",
          "release",
          "release",
        ]);
        if (op === "msg") {
          const m = add();
          if (live && rnd() < 0.85) {
            w.sync.insert(m);
            if (rnd() < 0.2) w.sync.insert({ ...m });
          }
        } else if (op === "drop") {
          live = false;
          w.sync.status(pick(["CHANNEL_ERROR", "CLOSED", "TIMED_OUT"]));
        } else if (op === "join") {
          live = true;
          w.sync.status("SUBSCRIBED");
        } else if (op === "resume") void w.sync.resume();
        else if (op === "older") void w.sync.loadOlder();
        else if (op === "send") w.sync.sent(add());
        else if (w.held.length) w.held.splice(Math.floor(rnd() * w.held.length), 1)[0]();
        await flush();
      }
      // Settle: deliver every reply, then catch up once more (a reconnect or foreground resume), until quiet.
      for (let k = 0; k < 500 && w.held.length; k += 1) {
        w.held.shift()!();
        await flush();
      }
      const last = w.sync.resume();
      for (let k = 0; k < 500; k += 1) {
        if (w.held.length) w.held.shift()!();
        await flush();
      }
      await last;
      const truth = truthIds(w);
      const got = heldIds(w);
      const tailOk =
        new Set(got).size === got.length &&
        JSON.stringify(got) === JSON.stringify(truth.slice(truth.length - got.length)) &&
        got.at(-1) === truth.at(-1);
      // Scrolling to the top must reach the whole conversation, in order.
      const older = (async () => {
        for (let i = 0; i < 1000 && w.sync.state().hasMore; i += 1) {
          const p = w.sync.loadOlder();
          for (let k = 0; k < 5 && w.held.length; k += 1) w.held.shift()!();
          await p;
        }
      })();
      await older;
      const all = JSON.stringify(heldIds(w)) === JSON.stringify(truthIds(w));
      if (!tailOk || !all) failures.push(`case ${run}: tail ${tailOk}, full history ${all}`);
    }
    expect(failures).toEqual([]);
  }, 120_000);
});
