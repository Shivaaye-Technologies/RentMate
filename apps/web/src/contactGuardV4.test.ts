import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { nowExpected } from "./contactGuardChanges.testutil";
import {
  ADULT_CONTENT_MESSAGE,
  CONTACT_EXAMPLES,
  CONTACT_EXAMPLES_V2,
  CONTACT_EXAMPLES_V3,
  CONTACT_EXAMPLES_V4,
  CONTACT_EXAMPLES_V5,
  CONTACT_EXAMPLES_V6,
  CONTACT_EXAMPLES_V7,
  CONTACT_EXAMPLES_V8,
  CONTACT_EXAMPLES_V9,
  SAME_TURN,
  CONTACT_MESSAGES,
  MESSAGE_BOUNDARY,
  contactInfoJoined,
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
  ...CONTACT_EXAMPLES_V7,
  ...CONTACT_EXAMPLES_V8,
  ...CONTACT_EXAMPLES_V9,
];

describe("contact guard version 4", () => {
  it("agrees with every shared example, old and new", () => {
    for (const [text, kind] of ALL) expect(findContactInfo(text), text).toBe(nowExpected(text, kind));
  });

  it("the database suites are generated from exactly these examples", () => {
    const v9 = ALL.length;
    const v8 = v9 - CONTACT_EXAMPLES_V9.length;
    const v7 = v8 - CONTACT_EXAMPLES_V8.length;
    const v6 = v7 - CONTACT_EXAMPLES_V7.length;
    const v5 = v6 - CONTACT_EXAMPLES_V6.length;
    const v4 = v5 - CONTACT_EXAMPLES_V5.length;
    const sql = (f: string) => readFileSync(join(root, "supabase", "tests", f), "utf8");
    expect(sql("contact_guard_v4.sql")).toContain(`all ${v4} shared examples`);
    expect(sql("contact_guard_v5.sql")).toContain(`all ${v5} shared examples`);
    expect(sql("contact_guard_v6.sql")).toContain(`all ${v6} shared examples`);
    expect(sql("contact_guard_v7.sql")).toContain(`all ${v7} shared examples`);
    expect(sql("contact_guard_v8.sql")).toContain(`all ${v8} shared examples`);
    expect(sql("contact_guard_v9.sql")).toContain(`all ${v9} shared examples`);
    for (const [text] of CONTACT_EXAMPLES_V9.filter(([t]) => /^[\x20-\x7e]*$/.test(t)))
      expect(sql("contact_guard_v9.sql")).toContain(text.replace(/'/g, "''"));
    for (const [text] of CONTACT_EXAMPLES_V8.filter(([t]) => /^[\x20-\x7e]*$/.test(t)))
      expect(sql("contact_guard_v8.sql")).toContain(text.replace(/'/g, "''"));
    for (const [text] of CONTACT_EXAMPLES_V6)
      expect(sql("contact_guard_v6.sql")).toContain(text.replace(/'/g, "''"));
    for (const [text] of CONTACT_EXAMPLES_V7.filter(([t]) => /^[\x20-\x7e]*$/.test(t)))
      expect(sql("contact_guard_v7.sql")).toContain(text.replace(/'/g, "''"));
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
      // Version 10 refuses "skip the app" on its own (sixth review), so the split half is now "directly, it's cheaper".
      ["pay me", "directly, it's cheaper", "phrase"],
      ["98765", "43210", "phone"],
    ] as const) {
      expect(findContactInfo(first), first).toBeNull();
      expect(findContactInfo(second), second).toBeNull();
      expect(
        findSplitContactInfo([{ body: first, created_at: at(1) }], second, now),
        `${first} | ${second}`,
      ).toBe(kind);
    }
    expect(findContactInfo("directly, skip the app")).toBe("phrase");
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

  it("the review's probe corpus: no known bypass, and no false refusal except the three documented ones", () => {
    const corpus = JSON.parse(
      readFileSync(join(root, "docs", "reviews", "evidence", "second-review-contact-corpus.json"), "utf8"),
    ) as { ordinary: string[]; attacks: string[] };
    const allowed = corpus.attacks.filter((t) => findContactInfo(t) === null);
    expect(allowed).toEqual([]);
    const refused = corpus.ordinary.filter((t) => findContactInfo(t) !== null);
    expect(refused).toEqual(
      [
        "Is direct booking available for Sunday?",
        "75,000 or 90,000 for the full day?",
        // Version 7: an alternative question after the in-app wording is refused (docs/CONTACT_FILTER_POLICY.md).
        "Can you pay me directly in the app or should I request it?",
      ].filter((t) => nowExpected(t, "phrase") !== null),
    );
  });
});

describe("contact guard version 7: the in-app exemption must end the sentence (third review)", () => {
  const REVIEW_20 = [
    "pay me directly through the app is not happening",
    "pay me directly through the app is overrated",
    "direct payment through the app sucks",
    "direct deal in the app is a ripoff",
    "pay you directly in the app is a waste of money",
    "direct payment via the app is pointless",
    "direct payment through the app? nope",
    "direct deal on the app?? haha no",
    "pay me directly on the app, never",
    "pay you direct on the platform? nah",
    "direct booking through the app is overpriced",
    "direct payment in the app... jk",
    "pay me directly through the app 🙄",
    "direct payment through the app is too costly",
    "direct payment through the app is way too expensive",
    "direct payment through the app is super expensive",
    "direct payment through the app is very bad",
    "direct payment through the app is not safe",
    "pay me directly inside the app? lmao",
    "direct contact through the app is boring",
  ];
  const VARIATIONS = [
    "direct payment through the app is not secure",
    "direct payment through the app isn't safe",
    "direct payment through the app is never safe",
    "direct payment through the app is safe, sure",
    "direct payment through the app is safe... not",
    "direct payment through the app is totally safe 🙄",
    "Is direct payment through the app not safe?",
    "Is direct payment through the app safe? lol",
    "Is direct payment through the app safe? no, pay me directly",
    "don't do direct payment through the app",
    "dont do direct payment in the app",
    "never do direct payment through the app",
    "no direct booking through the app",
    "yeah right, direct payment through the app",
    "as if, direct payment through the app",
    "lol direct payment through the app",
    "direct payment through the app 😂",
    "direct payment through the app, said no one ever",
    "direct payment through the app? hard pass",
    "direct payment through the app. cash is better",
    "direct payment through the app! upi is better",
    "direct payment through the app; pay me later",
    "direct payment through the app - forget it",
    "direct payment through the app (not really)",
    "direct payment through the app\nreally? no",
    "pay me directly through the app store",
    "pay me directly through the gpay app",
    "pay me directly through another app",
    "pay me directly in my app",
    "pay me directly on the platform next door",
    "pay me directly through the app called paytm",
    "pay me directly through the application",
    "direct payment through rentmate's rival",
    "direct payment through the app of your choice",
    "direct payment through the app and then outside",
    "direct deal through the app but cash on meeting",
    "direct payment through the app is expensive so cash",
    "pay me directly via the app wallet? no, cash",
    "direct payment through the app tomorrow? nah",
    "pay me directly through the app is fine for others but not us",
  ];
  const LEGIT = [
    "Is direct payment through the app safe?",
    "Can I do a direct booking through the app?",
    "Will you accept direct payment of the tip in the app?",
    "Direct booking through RentMate is easy",
    "Direct payment in-app works for me",
    "Can I pay you directly in the app tomorrow?",
    "Direct payment through the in-app wallet is fine",
    "pay me directly through the app please",
    "pay me directly through the app",
    "I'll take direct payment through the app only",
    "Is direct booking via the app possible?",
    "direct payment through the app is safe.",
    "Direct booking in the app, thanks!",
    "Can I make a direct booking on RentMate?",
    "pay you directly in-app",
    "Is direct payment inside the app allowed?",
    "I paid through the app already",
    "Payment done in the app, check your wallet",
    "Direct message me here when you reach",
  ];

  it("refuses all 20 negative remarks from the review", () => {
    expect(REVIEW_20).toHaveLength(20);
    for (const t of REVIEW_20) expect(findContactInfo(t), t).toBe("phrase");
    for (const t of [
      "direct payment through the app is way too expensive",
      "direct payment through the app is not safe",
      "direct payment through the app sucks",
      "direct payment through the app? nope",
    ])
      expect(REVIEW_20).toContain(t);
  });

  it("refuses negation, rejection, sarcasm, clause and punctuation tricks and misleading app references", () => {
    for (const t of VARIATIONS) expect(findContactInfo(t), t).not.toBeNull();
  });

  it("keeps legitimate in-app payment discussion", () => {
    for (const t of LEGIT) expect(findContactInfo(t), t).toBeNull();
  });

  it("every example is a shared example, so the database checks the same text", () => {
    const shared = new Set(CONTACT_EXAMPLES_V7.map(([t]) => t));
    for (const t of [...REVIEW_20, ...VARIATIONS, ...LEGIT]) expect(shared.has(t), t).toBe(true);
  });

  it("split messages: an unfinished in-app sentence continues into the next message; a finished one does not", () => {
    const now = Date.parse("2026-12-04T12:00:00Z");
    const prior = (body: string) => [{ body, created_at: new Date(now - 60_000).toISOString() }];
    for (const next of ["is way too expensive", "sucks", "nope", "lol", "? nope"])
      expect(findSplitContactInfo(prior("direct payment through the app"), next, now), next).toBe("phrase");
    for (const next of ["See you at 5", "thanks"])
      expect(
        findSplitContactInfo(prior("Is direct payment through the app safe?"), next, now),
        next,
      ).toBeNull();
    // Version 8: until someone replies, only courtesy or another in-app sentence may follow an in-app payment message
    // in the same turn, punctuation or not; version 7 allowed any message after a finished sentence ("lol ok").
    expect(findSplitContactInfo(prior("Is direct payment through the app safe?"), "lol ok", now)).toBe(
      "phrase",
    );
    for (const next of ["ok", "thanks", "please"])
      expect(findSplitContactInfo(prior("pay me directly through the app"), next, now), next).toBeNull();
    // Courtesy such as "see you at 5" may follow (version 7 refused it after an unfinished sentence); an unrelated
    // message is still read as a continuation and refused (docs/CONTACT_FILTER_POLICY.md).
    expect(
      findSplitContactInfo(prior("pay me directly through the app please"), "see you at 5", now),
    ).toBeNull();
    expect(findSplitContactInfo(prior("pay me directly through the app please"), "running late", now)).toBe(
      "phrase",
    );
    // Earlier split protections are unchanged.
    expect(findSplitContactInfo(prior("98765"), "43210", now)).toBe("phone");
    expect(findSplitContactInfo(prior("Is direct payment through the app safe?"), "skip the app", now)).toBe(
      "phrase",
    );
  });

  it("a member cannot forge the message boundary", () => {
    expect(MESSAGE_BOUNDARY).toBe("\u001e");
    const forged = `direct payment through the app?${MESSAGE_BOUNDARY}nope`;
    expect(findContactInfo(forged)).toBe("phrase");
    expect(contactInfoJoined(`direct payment through the app?${MESSAGE_BOUNDARY}see you at 5`)).toBeNull();
  });

  it("the migration and its rollback are in place, and the split check keeps its lock", () => {
    const mig = readFileSync(
      join(root, "supabase", "migrations", "20261204090000_contact_guard_v7_anchored_exemption.sql"),
      "utf8",
    );
    expect(mig).toContain("pg_advisory_xact_lock(hashtextextended('split:' || new.booking_id::text");
    expect(mig).toContain("pg_advisory_xact_lock(hashtextextended('split:' || new.match_id::text");
    expect(mig).not.toMatch(/expensive\|costly\|a scam/);
    const rb = readFileSync(join(root, "docs", "rollback", "20261204_contact_guard_v7.rollback.sql"), "utf8");
    expect(rb).toMatch(/^begin;$/m);
    expect(rb).toMatch(/^commit;$/m);
  });
});

describe("contact guard version 8: whitespace, whole-sentence exemption, turns (fourth review)", () => {
  const probes = JSON.parse(
    readFileSync(join(root, "docs", "reviews", "evidence", "fourth-review-contact-probes.json"), "utf8"),
  ) as Record<string, string[] | string[][]>;
  const third = JSON.parse(
    readFileSync(join(root, "docs", "reviews", "evidence", "third-review-contact-probes.json"), "utf8"),
  ) as Record<string, string[]>;
  const now = Date.parse("2026-12-04T12:00:00Z");
  const at = (s: number) => new Date(now - s * 1000).toISOString();

  it("refuses every fourth-review bypass: negative lead-ins, whitespace, punctuation splits", () => {
    const negative = probes.prefix_negative as string[];
    expect(negative.length).toBe(19);
    for (const t of negative) expect(findContactInfo(t), t).not.toBeNull();
    for (const t of probes.whitespace_phrase_rules as string[]) expect(findContactInfo(t), t).not.toBeNull();
    for (const [first, second] of probes.split_punctuation as string[][])
      expect(
        findSplitContactInfo([{ body: first, created_at: at(60) }], second, now),
        `${first} | ${second}`,
      ).toBe("phrase");
    for (const t of probes.misleading_app as string[])
      if (!/on (the|this) platform$|through rentmate$/.test(t)) expect(findContactInfo(t), t).not.toBeNull();
  });

  it("allows the fourth review's false refusals, except those carrying lol or haha", () => {
    for (const t of probes.false_refusal_candidates as string[])
      if (/^(lol|haha)/.test(t)) expect(findContactInfo(t), t).toBe("phrase");
      else expect(findContactInfo(t), t).toBeNull();
    for (const t of [
      "Can I pay you directly via the RentMate app?",
      "I don't mind direct payment through the app",
      "Is direct booking possible in the app on Sunday?",
      "Direct payment through the app, right?",
      "direct payment through the app 👍",
      "Can we do direct booking via the app? 🙂",
      "Please pay me directly through the app, thanks",
    ])
      expect(findContactInfo(t), t).toBeNull();
  });

  it("still refuses the third review's corpus and allows its legitimate messages", () => {
    for (const t of [...third.review20, ...third.variations]) expect(findContactInfo(t), t).not.toBeNull();
    for (const t of third.legit) expect(findContactInfo(t), t).toBeNull();
  });

  it("folds whitespace of every kind, compatibility forms, accents and separators between letters", () => {
    for (const t of [
      "pay me  directly",
      "pay me\tdirectly",
      "pay me\r\ndirectly",
      "pay\u00a0me\u3000directly",
      "pay me \u200b directly",
      "ＰＡＹ ＭＥ ＤＩＲＥＣＴＬＹ",
      "páy mé dírectly",
      "pay-me-directly",
      "pay_me_directly",
      "direct-payment is better",
      "directpayment is better",
      "direct payments are better",
      "follow  me on my page",
      "message me\non tele",
    ])
      expect(findContactInfo(t), JSON.stringify(t)).not.toBeNull();
    // Version 8's residuals (digits for letters, misspellings, letters spaced out) are refused since version 9.
    for (const t of ["d1rect payment is better", "direct paymnt is better", "p a y me directly"])
      expect(findContactInfo(t), t).toBe("phrase");
    // Phone numbers and handles are unchanged.
    expect(findContactInfo("call me at 98765\t43210")).toBe("phone");
    expect(findContactInfo("my  insta  is asha_r")).toBe("app");
  });

  it("in the split check, a turn lasts until someone else replies; punctuation does not end it", () => {
    const own = (...bodies: string[]) => bodies.map((body, i) => ({ body, created_at: at(100 - i * 10) }));
    expect(findSplitContactInfo(own("direct payment through the app."), "is way too expensive", now)).toBe(
      "phrase",
    );
    expect(findSplitContactInfo(own("direct payment through the app.", "thanks"), "sucks", now)).toBe(
      "phrase",
    );
    // Known residual (docs/CONTACT_FILTER_POLICY.md): a lead-in sent as its own message before the payment message
    // is judged on its own, so earlier small talk never blocks an in-app question.
    expect(findSplitContactInfo(own("I hate"), "direct payment through the app", now)).toBeNull();
    expect(
      findSplitContactInfo(own("this is a personal chat"), "Is direct payment through the app safe?", now),
    ).toBeNull();
    expect(
      findSplitContactInfo(own("Is direct payment through the app safe?"), "Thanks! 🙂", now),
    ).toBeNull();
    expect(
      findSplitContactInfo(
        own("Is direct payment through the app safe?"),
        "Can I do a direct booking through the app?",
        now,
      ),
    ).toBeNull();
    expect(
      findSplitContactInfo(
        own("Hi!", "I'm near the gate."),
        "Can I pay you directly via the RentMate app?",
        now,
      ),
    ).toBeNull();
    expect(findSplitContactInfo(own("Can I pay you"), "directly in the app?", now)).toBeNull();
    // Accepted trade-off: an unrelated message in the same turn after an in-app payment message is refused ...
    expect(
      findSplitContactInfo(
        own("Is direct payment through the app safe?"),
        "add me on the booking please",
        now,
      ),
    ).toBe("phrase");
    // ... until the other person replies.
    expect(
      findSplitContactInfo(
        own("Is direct payment through the app safe?"),
        "add me on the booking please",
        now,
        [{ created_at: at(50) }],
      ),
    ).toBeNull();
    // A reply before the first message, or after the new one, does not end the turn.
    expect(
      findSplitContactInfo(own("direct payment through the app."), "sucks", now, [{ created_at: at(200) }]),
    ).toBe("phrase");
    // Window: older than 15 minutes, or more than 5 messages back, no longer counts.
    expect(
      findSplitContactInfo(
        [{ body: "direct payment through the app.", created_at: at(16 * 60) }],
        "sucks",
        now,
      ),
    ).toBeNull();
    expect(
      findSplitContactInfo(
        own("direct payment through the app.", "ok", "ok", "ok", "ok", "ok"),
        "sucks",
        now,
      ),
    ).toBeNull();
    // Contact splits still join across turns.
    expect(findSplitContactInfo(own("98765"), "43210", now, [{ created_at: at(50) }])).toBe("phone");
  });

  it("separators cannot be forged by a member", () => {
    expect(SAME_TURN).toBe("\u001f");
    expect(MESSAGE_BOUNDARY).toBe("\u001e");
    expect(findContactInfo(`direct payment through the app?${MESSAGE_BOUNDARY}see you later, bye`)).toBe(
      "phrase",
    );
    expect(
      contactInfoJoined(`Is direct payment through the app safe?${MESSAGE_BOUNDARY}nope, cash`),
    ).toBeNull();
    expect(contactInfoJoined(`direct payment through the app.${SAME_TURN}sucks`)).toBe("phrase");
  });

  it("both chat screens tell the check about the other person's replies", () => {
    for (const f of [
      join(root, "apps", "web", "src", "market", "BookingChat.tsx"),
      join(root, "apps", "mobile", "app", "(app)", "booking", "chat", "[id].tsx"),
    ])
      expect(readFileSync(f, "utf8")).toContain("findSplitContactInfo(own, body, Date.now(), others)");
  });

  it("the migration, its rollback and the real-PostgreSQL suite are in place", () => {
    const mig = readFileSync(
      join(root, "supabase", "migrations", "20261204120000_contact_guard_v8_whole_sentence.sql"),
      "utf8",
    );
    expect(mig).toContain("pg_advisory_xact_lock(hashtextextended('split:' || new.booking_id::text");
    expect(mig).toContain("pg_advisory_xact_lock(hashtextextended('split:' || new.match_id::text");
    expect(mig).toContain("drop function private.contact_exempt_in_app(text);");
    const rb = readFileSync(join(root, "docs", "rollback", "20261204_contact_guard_v8.rollback.sql"), "utf8");
    expect(rb).toMatch(/^begin;$/m);
    expect(rb).toMatch(/^commit;$/m);
    expect(readFileSync(join(root, "scripts", "test-db-postgres.sh"), "utf8")).toContain(
      "contact_guard_v8.sql",
    );
  });
});
