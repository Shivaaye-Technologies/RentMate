import { describe, expect, it } from "vitest";
import {
  ADULT_CONTENT_MESSAGE,
  CHAT_AFTER_RPC,
  createChatSync,
  CHAT_PAGE_SIZE,
  CONTACT_MESSAGES,
  chatSendErrorMessage,
  findSplitContactInfo,
  mergeMessages,
  olderCursor,
} from "../lib/shared";

describe("Android uses the website's booking chat rules", () => {
  it("same page size, merge and cursor", () => {
    expect(CHAT_PAGE_SIZE).toBe(50);
    const a = {
      id: "a",
      sender_id: "x",
      kind: "text",
      body: "hi",
      created_at: "2026-12-03T10:00:00.000001+00:00",
    };
    const b = { ...a, id: "b", created_at: "2026-12-03 10:00:00.000002+00" };
    expect(mergeMessages([b], [a, b]).map((m) => m.id)).toEqual(["a", "b"]);
    expect(olderCursor([b, a])).toEqual({ p_before_created_at: a.created_at, p_before_id: "a" });
  });
  it("same split-message check and refusal wording", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    expect(findSplitContactInfo([{ body: "98765", created_at: "2026-12-03T11:59:00Z" }], "43210", now)).toBe(
      "phone",
    );
    expect(chatSendErrorMessage({ code: "23514", details: "contact:phone", message: "x" })).toBe(
      CONTACT_MESSAGES.phone,
    );
    expect(chatSendErrorMessage({ code: "23514", message: ADULT_CONTENT_MESSAGE })).toBe(
      ADULT_CONTENT_MESSAGE,
    );
  });
});

describe("Android runs the same chat sync controller", () => {
  it("catches up after a reconnect, including messages missed before a live one", async () => {
    const rows: { id: string; sender_id: string; kind: string; body: string; created_at: string }[] = [];
    const add = (n: number) =>
      rows.push({
        id: `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`,
        sender_id: "a",
        kind: "text",
        body: `m${n}`,
        created_at: new Date(Date.parse("2026-12-03T10:00:00Z") + n * 60_000).toISOString(),
      });
    const client = {
      rpc: async (fn: string, a: Record<string, unknown>) => {
        const sorted = rows
          .slice()
          .sort((x, y) => x.created_at.localeCompare(y.created_at) || x.id.localeCompare(y.id));
        if (fn === CHAT_AFTER_RPC) {
          const t = String(a.p_after_created_at);
          return {
            data: sorted.filter(
              (m) => m.created_at > t || (m.created_at === t && m.id > String(a.p_after_id)),
            ),
            error: null,
          };
        }
        return { data: sorted.reverse().slice(0, Number(a.p_limit)), error: null };
      },
    };
    const s = createChatSync({ client, bookingId: "b1", onState: () => {} });
    add(1);
    s.status("SUBSCRIBED");
    await s.resume();
    s.status("CLOSED");
    add(2);
    add(3);
    add(4);
    s.insert(rows[3]); // live message after the gap
    s.status("SUBSCRIBED");
    await s.resume();
    expect(s.state().messages.map((m) => m.body)).toEqual(["m1", "m2", "m3", "m4"]);
  });
});
