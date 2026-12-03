import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  ADULT_CONTENT_MESSAGE,
  CONTACT_EXAMPLES,
  CONTACT_EXAMPLES_V2,
  CONTACT_EXAMPLES_V3,
  CONTACT_EXAMPLES_V4,
  CONTACT_EXAMPLES_V5,
  CONTACT_EXAMPLES_V6,
  CONTACT_MESSAGES,
  SPLIT_WINDOW,
  chatSendErrorMessage,
  findContactInfo,
  findSplitContactInfo,
} from "./contactGuard";

const root = join(__dirname, "..", "..", "..");
const ALL = [
  ...CONTACT_EXAMPLES,
  ...CONTACT_EXAMPLES_V2,
  ...CONTACT_EXAMPLES_V3,
  ...CONTACT_EXAMPLES_V4,
  ...CONTACT_EXAMPLES_V5,
  ...CONTACT_EXAMPLES_V6,
];

describe("contact guard version 4", () => {
  it("agrees with every shared example, old and new", () => {
    for (const [text, kind] of ALL) expect(findContactInfo(text), text).toBe(kind);
  });

  it("the database suites are generated from exactly these examples", () => {
    const v6 = ALL.length;
    const v5 = v6 - CONTACT_EXAMPLES_V6.length;
    const v4 = v5 - CONTACT_EXAMPLES_V5.length;
    const sql = (f: string) => readFileSync(join(root, "supabase", "tests", f), "utf8");
    expect(sql("contact_guard_v4.sql")).toContain(`all ${v4} shared examples`);
    expect(sql("contact_guard_v5.sql")).toContain(`all ${v5} shared examples`);
    expect(sql("contact_guard_v6.sql")).toContain(`all ${v6} shared examples`);
    for (const [text] of CONTACT_EXAMPLES_V6)
      expect(sql("contact_guard_v6.sql")).toContain(text.replace(/'/g, "''"));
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

describe("contact guard version 5: context, not keywords", () => {
  const REVIEW = [
    "Is direct payment through the app safe?",
    "Can I do a direct booking through the app?",
    "add me on the booking please",
    "follow me on the map, I'm at gate 3",
    "Saw it on tele last night",
    "snap me a photo of the menu",
    "This is a personal chat",
  ];

  it("sends the seven messages the independent review found blocked", () => {
    for (const t of REVIEW) expect(findContactInfo(t), t).toBeNull();
    for (const t of REVIEW) expect(CONTACT_EXAMPLES_V5).toContainEqual([t, null]);
  });

  it("still refuses moving the chat or payment off the platform", () => {
    for (const t of [
      "pay me directly, not through the app",
      "direct payment please, skip the app",
      "direct booking is better",
      "let's move to personal chat",
      "what's your personal number",
      "follow me on my page",
      "meet outside the app",
    ])
      expect(findContactInfo(t), t).toBe("phrase");
    for (const t of [
      "follow me on the gram",
      "message me on tele",
      "snap me tonight",
      "tg me after 9",
      "on snap",
    ])
      expect(findContactInfo(t), t).toBe("app");
  });

  it("keeps catching obfuscation, punctuation and shorthand", () => {
    for (const t of [
      "9 8 7 6 5 - 4 3 2 1 0",
      "98765.432l0",
      "nine eight seven six five, four three two one zero",
    ])
      expect(findContactInfo(t), t).toBe("phone");
    for (const t of ["tg asha_r", "insta: asha.reads", "snap asha92", "telegrm", "whatsaap pe"])
      expect(findContactInfo(t), t).toBe("app");
  });

  it("an in-app mention does not excuse other contact details in the same message", () => {
    expect(findContactInfo("direct payment through the app or gpay me")).toBe("app");
    expect(findContactInfo("pay me directly in the app, or call 98765 43210")).toBe("phone");
  });

  it("splitting still works with the new rules, and ordinary splits still send", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    const at = (m: number) => new Date(now - m * 60_000).toISOString();
    // Each half passes alone; together they are refused.
    for (const [first, second, kind] of [
      ["follow me", "on my page", "phrase"],
      ["message me", "on tele", "app"],
      ["let's move to", "personal chat", "phrase"],
      ["pay me", "directly, skip the app", "phrase"],
      ["98765", "43210", "phone"],
    ] as const) {
      expect(findContactInfo(first), first).toBeNull();
      expect(findContactInfo(second), second).toBeNull();
      expect(
        findSplitContactInfo([{ body: first, created_at: at(1) }], second, now),
        `${first} | ${second}`,
      ).toBe(kind);
    }
    expect(
      findSplitContactInfo([{ body: "follow me", created_at: at(1) }], "on the map, gate 3", now),
    ).toBeNull();
    expect(
      findSplitContactInfo([{ body: "Can I pay you", created_at: at(1) }], "directly in the app?", now),
    ).toBeNull();
  });

  it("documents the policy for ambiguous messages", () => {
    const doc = readFileSync(join(root, "docs", "CONTACT_FILTER_POLICY.md"), "utf8").toLowerCase();
    for (const word of ["direct", "tele", "snap me", "personal", "trade-off"]) expect(doc).toContain(word);
  });
});

describe("contact guard version 6: the in-app exemption must be attached (second review, finding 2)", () => {
  const BYPASSES = [
    "pay me directly lol, through the app is a scam",
    "Direct payment is better, through the app is expensive",
    "I'll pay you outside, in the app fees are high",
    "direct deal, in app costs extra",
  ];

  it("refuses the four payment bypasses and the handle after a comma", () => {
    for (const t of BYPASSES) expect(findContactInfo(t), t).toBe("phrase");
    expect(findContactInfo("I'm on tele, asha_r")).toBe("app");
    expect(findContactInfo("wa pe aao")).toBe("app");
  });

  it("keeps the exemption only for in-app wording in the same clause, close to the phrase", () => {
    for (const t of [
      "Is direct payment through the app safe?",
      "Can I do a direct booking through the app?",
      "Will you accept direct payment of the tip in the app?", // three words between
      "Direct payment in-app works for me",
      "Can you pay me directly in the app or should I request it?",
    ])
      expect(findContactInfo(t), t).toBeNull();
    // Four ordinary words between is too far; a clause break or conjunction breaks the link.
    expect(findContactInfo("Will you accept direct payment of the small tip in the app?")).toBe("phrase");
    expect(findContactInfo("direct payment, through the app")).toBe("phrase");
    expect(findContactInfo("direct payment but through the app")).toBe("phrase");
    expect(findContactInfo("direct payment lol through the app")).toBe("phrase");
  });

  it("negative remarks about the app never create an exemption", () => {
    for (const t of [
      "pay me directly through the app is expensive",
      "direct payment in app costs extra",
      "direct booking through the app takes a cut",
      "direct deal in the app lol",
      "pay me directly through the app jk",
      "direct payment through the app, it's a scam",
    ])
      expect(findContactInfo(t), t).toBe("phrase");
  });

  it("every direct phrase must be exempt on its own", () => {
    expect(findContactInfo("direct payment through the app? no, pay me directly")).toBe("phrase");
    expect(findContactInfo("Direct booking via the app costs more, pay me direct")).toBe("phrase");
  });

  it("keeps the split-message check: halves that pass alone are refused together", () => {
    const now = Date.parse("2026-12-03T12:00:00Z");
    const at = (m: number) => new Date(now - m * 60_000).toISOString();
    for (const [first, second] of [
      ["pay me", "directly lol, through the app is a scam"],
      ["I'm on", "tele, asha_r"],
    ] as const) {
      expect(findContactInfo(first), first).toBeNull();
      expect(
        findSplitContactInfo([{ body: first, created_at: at(1) }], second, now),
        `${first} | ${second}`,
      ).not.toBeNull();
    }
  });

  it("the review's probe corpus: no known bypass, and no false refusal except the two documented ones", () => {
    const corpus = JSON.parse(
      readFileSync(join(root, "docs", "reviews", "evidence", "second-review-contact-corpus.json"), "utf8"),
    ) as { ordinary: string[]; attacks: string[] };
    const allowed = corpus.attacks.filter((t) => findContactInfo(t) === null);
    expect(allowed).toEqual([]);
    const refused = corpus.ordinary.filter((t) => findContactInfo(t) !== null);
    expect(refused).toEqual([
      "Is direct booking available for Sunday?",
      "75,000 or 90,000 for the full day?",
    ]);
  });
});
