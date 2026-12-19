import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  CHAT_PAGE_RPC,
  CHAT_PAGE_SIZE,
  compareMessages,
  loadChatPage,
  mergeMessages,
  olderCursor,
  timeKey,
  type ChatMessage,
  type ChatRpcClient,
} from "./bookingChatHistory";

const root = join(__dirname, "..", "..", "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");

/** In-memory booking_messages_page with the database's rules: newest first, (created_at, id) cursor, 1..100 rows. */
function fakeServer(all: ChatMessage[]) {
  const calls: Record<string, unknown>[] = [];
  const client: ChatRpcClient = {
    rpc: async (fn, a) => {
      calls.push(a);
      if (fn !== CHAT_PAGE_RPC) return { data: null, error: { code: "42883", message: "no such function" } };
      if ((a.p_before_created_at == null) !== (a.p_before_id == null))
        return {
          data: null,
          error: { code: "22023", message: "A history cursor needs both created_at and id." },
        };
      const limit = Math.min(Math.max(Number(a.p_limit ?? 50), 1), 100);
      const cursor =
        a.p_before_created_at == null
          ? null
          : ({ id: a.p_before_id, created_at: a.p_before_created_at } as ChatMessage);
      const rows = all
        .filter((m) => m.booking_id === a.p_booking)
        .filter((m) => !cursor || compareMessages(m, cursor) < 0)
        .sort((x, y) => compareMessages(y, x))
        .slice(0, limit);
      return { data: rows, error: null };
    },
  };
  return { client, calls };
}

const pad = (n: number, w = 4) => String(n).padStart(w, "0");
/** n messages; every third pair shares a timestamp (as a booking and its notice do), microseconds included. */
function conversation(n: number, booking = "b1"): ChatMessage[] {
  return Array.from({ length: n }, (_, i) => {
    const sec = Math.floor(i / 2) * 3;
    return {
      id: `00000000-0000-4000-8000-${pad(i % 7, 4)}${pad(i, 8)}`,
      booking_id: booking,
      sender_id: i % 2 ? "a" : "b",
      kind: "text",
      body: `m${i}`,
      created_at: `2026-12-03T10:${pad(Math.floor(sec / 60) % 60, 2)}:${pad(sec % 60, 2)}.${pad(i % 2 ? 123456 : 123456, 6)}+00:00`,
    };
  });
}

async function readAll(client: ChatRpcClient, booking = "b1") {
  let page = await loadChatPage(client, booking, null);
  let held = page.messages;
  let pages = 1;
  while (page.hasMore) {
    page = await loadChatPage(client, booking, olderCursor(held));
    held = mergeMessages(held, page.messages);
    pages += 1;
  }
  return { held, pages };
}

describe("booking chat history: one contract for web and Android", () => {
  it("opens on the newest page, oldest-first within it", async () => {
    const all = conversation(120);
    const { client, calls } = fakeServer(all);
    const page = await loadChatPage(client, "b1", null);
    const sorted = all.slice().sort(compareMessages);
    expect(page.messages).toEqual(sorted.slice(-CHAT_PAGE_SIZE));
    expect(page.hasMore).toBe(true);
    expect(calls[0]).toEqual({ p_booking: "b1", p_limit: CHAT_PAGE_SIZE + 1 });
  });

  it("pages through a long conversation with no gaps or repeats, ties included", async () => {
    const all = conversation(1037);
    const { client } = fakeServer(all);
    const { held, pages } = await readAll(client);
    expect(held.map((m) => m.id)).toEqual(
      all
        .slice()
        .sort(compareMessages)
        .map((m) => m.id),
    );
    expect(new Set(held.map((m) => m.id)).size).toBe(1037);
    expect(pages).toBe(Math.ceil(1037 / CHAT_PAGE_SIZE));
  });

  it("handles page boundaries exactly: 0, 1, 50, 51 and 100 messages", async () => {
    for (const [n, firstHasMore, pages] of [
      [0, false, 1],
      [1, false, 1],
      [50, false, 1],
      [51, true, 2],
      [100, true, 2],
    ] as const) {
      const { client } = fakeServer(conversation(n));
      const first = await loadChatPage(client, "b1", null);
      expect(first.hasMore, `n=${n}`).toBe(firstHasMore);
      const r = await readAll(client);
      expect(r.held.length, `n=${n}`).toBe(n);
      expect(r.pages, `n=${n}`).toBe(pages);
    }
  });

  it("never shows another booking's messages", async () => {
    const { client } = fakeServer([...conversation(30, "b1"), ...conversation(30, "b2")]);
    const { held } = await readAll(client, "b1");
    expect(held.every((m) => m.booking_id === "b1")).toBe(true);
  });

  it("removes duplicates however a message arrives (realtime, send response, overlapping page)", () => {
    const [a, b, c] = conversation(3);
    const realtimeCopy = { ...b, created_at: b.created_at.replace("T", " ").replace("+00:00", "+00") };
    let held = mergeMessages([], [a, b]);
    held = mergeMessages(held, [realtimeCopy]);
    held = mergeMessages(held, [b, c, c]);
    expect(held.map((m) => m.id)).toEqual([a.id, b.id, c.id]);
  });

  it("is order-independent: a send that lands while an older page is loading ends up in the same place", async () => {
    const all = conversation(140);
    const sorted = all.slice().sort(compareMessages);
    const { client } = fakeServer(all);
    const first = await loadChatPage(client, "b1", null);
    const olderPromise = loadChatPage(client, "b1", olderCursor(first.messages));
    const sent: ChatMessage = {
      id: "ffffffff-0000-4000-8000-000000000001",
      booking_id: "b1",
      sender_id: "a",
      kind: "text",
      body: "new while loading",
      created_at: "2026-12-03T23:59:59.999999+00:00",
    };
    all.push(sent);
    const viaSend = mergeMessages(first.messages, [sent]);
    const older = await olderPromise;
    const x = mergeMessages(mergeMessages(viaSend, [sent]), older.messages);
    const y = mergeMessages(mergeMessages(first.messages, older.messages), [sent, sent]);
    expect(x).toEqual(y);
    expect(x.at(-1)?.id).toBe(sent.id);
    expect(x.map((m) => m.id)).toEqual([...sorted.slice(-2 * CHAT_PAGE_SIZE), sent].map((m) => m.id));
  });

  it("orders by microseconds and then id, as the database does", () => {
    const m = (id: string, t: string): ChatMessage => ({
      id,
      sender_id: null,
      kind: "text",
      body: id,
      created_at: t,
    });
    const list = mergeMessages(
      [],
      [
        m("b", "2026-12-03T10:00:00.000002+00:00"),
        m("a", "2026-12-03 10:00:00.000002+00"),
        m("c", "2026-12-03T10:00:00.000001Z"),
        m("d", "2026-12-03T15:29:59.999999+05:30"),
      ],
    );
    expect(list.map((x) => x.id)).toEqual(["d", "c", "a", "b"]);
    expect(timeKey("2026-12-03T10:00:00.5+00:00")).toEqual([
      Date.parse("2026-12-03T10:00:00Z") / 1000,
      500000,
    ]);
  });

  it("refuses a half cursor and surfaces server errors instead of an empty chat", async () => {
    const { client } = fakeServer(conversation(5));
    await expect(
      loadChatPage(client, "b1", { p_before_created_at: "2026-12-03T10:00:00Z" } as never),
    ).rejects.toThrow(/needs both/);
    const broken: ChatRpcClient = {
      rpc: async () => ({ data: null, error: { code: "42501", message: "denied" } }),
    };
    await expect(loadChatPage(broken, "b1", null)).rejects.toMatchObject({ code: "42501" });
  });

  it("both apps use the same sync controller, subscription first, with catch-up triggers", () => {
    const web = read("apps/web/src/market/BookingChat.tsx");
    const android = read("apps/mobile/app/(app)/booking/chat/[id].tsx");
    for (const src of [web, android]) {
      expect(src).toContain("createChatSync(");
      expect(src).toContain(".subscribe((status) => s.status(status))");
      expect(src).toContain("s.insert(p.new as ChatMessage)");
      expect(src).toContain(".sent(data as unknown as ChatMessage)");
      expect(src).not.toMatch(/\.limit\(\d+\)/);
      expect(src).not.toMatch(/from\("booking_messages"\)\s*\.select/);
      expect(src).not.toContain("loadChatPage("); // history is fetched only by the controller
    }
    expect(web).toContain('addEventListener("visibilitychange"');
    expect(web).toContain('addEventListener("online"');
    expect(android).toContain('AppState.addEventListener("change"');
    expect(read("supabase/migrations/20261203160000_booking_messages_page.sql")).toContain(
      "security invoker",
    );
    expect(read("supabase/migrations/20261203190000_booking_messages_after.sql")).toContain(
      "security invoker",
    );
  });
});
