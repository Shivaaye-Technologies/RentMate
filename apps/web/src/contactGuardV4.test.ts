import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADULT_CONTENT_MESSAGE,
  CONTACT_EXAMPLES,
  CONTACT_EXAMPLES_V2,
  CONTACT_EXAMPLES_V3,
  CONTACT_EXAMPLES_V4,
  CONTACT_MESSAGES,
  SPLIT_WINDOW,
  chatSendErrorMessage,
  findContactInfo,
  findSplitContactInfo,
} from "./contactGuard";

const root = join(__dirname, "..", "..", "..");
const ALL = [...CONTACT_EXAMPLES, ...CONTACT_EXAMPLES_V2, ...CONTACT_EXAMPLES_V3, ...CONTACT_EXAMPLES_V4];

describe("contact guard version 4", () => {
  it("agrees with every shared example, old and new", () => {
    for (const [text, kind] of ALL) expect(findContactInfo(text), text).toBe(kind);
  });

  it("the database suite is generated from exactly these examples", () => {
    const sql = readFileSync(join(root, "supabase", "tests", "contact_guard_v4.sql"), "utf8");
    expect(sql).toContain(`all ${ALL.length} shared examples`);
  });

  it("catches spacing, punctuation and look-alike tricks", () => {
    for (const t of [
      "9.8.7.6.5.4.3.2.1.0",
      "98765-432l0",
      "(98765) 43210",
      "98​76543210",
      "nine eight seven six five four three two",
    ])
      expect(findContactInfo(t), t).toBe("phone");
    for (const t of ["tg: asha_r", "on tg", "snap asha92", "add me on snap", "telegaram", "whatsaap pe"])
      expect(findContactInfo(t), t).toBe("app");
  });

  it("does not block ordinary conversation", () => {
    for (const t of [
      "Oh snap, I forgot my umbrella",
      "ig the cafe opens at 9",
      "The cafe is outside the metro station",
      "Can we chat here about the plan?",
      "Booking for 2 hours, 750 tokens, table for 4",
      "See you at 7.30 pm at gate 2",
      "My flight lands at 6:45 and I'll be there by 8",
      "Prices were 750, 900, 1200",
    ])
      expect(findContactInfo(t), t).toBeNull();
  });
});

describe("rolling check across the sender's own recent messages", () => {
  const now = Date.parse("2026-12-03T12:00:00Z");
  const at = (minAgo: number) => new Date(now - minAgo * 60_000).toISOString();

  it("refuses a number split across consecutive messages", () => {
    expect(findSplitContactInfo([{ body: "98765", created_at: at(1) }], "43210", now)).toBe("phone");
    expect(
      findSplitContactInfo(
        [
          { body: "98", created_at: at(3) },
          { body: "765", created_at: at(2) },
          { body: "432", created_at: at(1) },
        ],
        "10",
        now,
      ),
    ).toBe("phone");
    expect(findSplitContactInfo([{ body: "find me on", created_at: at(1) }], "tele gram", now)).toBe("app");
  });

  it("only looks at the last 5 messages from the last 15 minutes", () => {
    expect(SPLIT_WINDOW).toEqual({ messages: 5, minutes: 15 });
    expect(findSplitContactInfo([{ body: "98765", created_at: at(16) }], "43210", now)).toBeNull();
    const many = [
      { body: "98765", created_at: at(7) },
      ...[6, 5, 4, 3, 2].map((m) => ({ body: "ok", created_at: at(m) })),
    ];
    expect(findSplitContactInfo(many, "43210", now)).toBeNull();
  });

  it("allows ordinary consecutive messages with numbers", () => {
    const prior = [
      { body: "Coffee at 5:30?", created_at: at(3) },
      { body: "Table for 2", created_at: at(2) },
      { body: "Room 204 on floor 3", created_at: at(1) },
    ];
    expect(findSplitContactInfo(prior, "Booking for 2 hours, 750 tokens", now)).toBeNull();
  });
});

describe("chat send errors", () => {
  it("names a contact-detail refusal only when the database marked it as one", () => {
    expect(
      chatSendErrorMessage({ code: "23514", details: "contact:phone", message: CONTACT_MESSAGES.phone }),
    ).toBe(CONTACT_MESSAGES.phone);
  });
  it("shows the adult-content refusal as itself, not as a contact problem", () => {
    const m = chatSendErrorMessage({ code: "23514", details: null, message: ADULT_CONTENT_MESSAGE });
    expect(m).toBe(ADULT_CONTENT_MESSAGE);
    expect(Object.values(CONTACT_MESSAGES)).not.toContain(m);
  });
  it("keeps rate-limit, permission and unknown failures neutral", () => {
    expect(
      chatSendErrorMessage({
        code: "P0001",
        message: "You are sending messages too fast. Please wait a moment.",
      }),
    ).toMatch(/too fast/);
    expect(
      chatSendErrorMessage({ code: "42501", message: "new row violates row-level security policy" }),
    ).toBe("You can't send messages in this chat.");
    expect(chatSendErrorMessage({ code: "XX000", message: "relation public.x does not exist" })).toBe(
      "Message not sent. Try again.",
    );
    expect(chatSendErrorMessage(null)).toBe("Message not sent. Try again.");
  });
});
