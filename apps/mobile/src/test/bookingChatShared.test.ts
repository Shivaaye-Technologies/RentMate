import { describe, expect, it } from "vitest";
import {
  ADULT_CONTENT_MESSAGE,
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
