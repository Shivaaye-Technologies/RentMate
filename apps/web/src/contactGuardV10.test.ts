import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nowExpected, nowExpectedSplit } from "./contactGuardChanges.testutil";
import { describe, expect, it } from "vitest";
import * as guard from "./contactGuard";
import {
  CONTACT_EXAMPLES_V10,
  contactNormalise,
  findContactInfo,
  findSplitContactInfo,
} from "./contactGuard";

// Contact guard version 10 (sixth independent review of 3a842f2). The website and the Android app share this module
// (apps/mobile/src/lib/shared.ts), so these tests cover both clients; the database runs the same regular expressions
// (checked below) and supabase/tests/contact_guard_v10.sql sends the same examples through the real chat triggers.
const root = join(__dirname, "..", "..", "..");
const corpus = JSON.parse(
  readFileSync(join(root, "docs", "reviews", "evidence", "sixth-review-remediation-corpus.json"), "utf8"),
) as {
  attack_single: string[];
  legit_single: string[];
  attack_split: string[][];
  attack_split_with_reply: [string, string][][];
  legit_split: string[][];
  accepted_false_positive_single: string[];
  accepted_false_positive_split: string[][];
  reclassified_not_contact: string[];
  documented_residual: string[];
  documented_residual_split: string[][];
};
const migration = readFileSync(
  join(root, "supabase", "migrations", "20261205180000_contact_guard_v10_separators_and_lookalikes.sql"),
  "utf8",
);
// Version 11 replaced some of these rules; its migration holds their current text and its review fixed one of the
// accepted false positives (apps/web/src/contactGuardV11.test.ts checks v11's rules on their own).
const migrationV11 = readFileSync(
  join(root, "supabase", "migrations", "20261207120000_contact_guard_v11_windows_and_lookalikes.sql"),
  "utf8",
);
const migrationV12 = readFileSync(
  join(root, "supabase", "migrations", "20261207190000_contact_guard_v12_bank_prices_and_spellings.sql"),
  "utf8",
);
const migrationV13 = readFileSync(
  join(root, "supabase", "migrations", "20261208090000_contact_guard_v13_number_runs_and_bank_intent.sql"),
  "utf8",
);
const migrationV14 = readFileSync(
  join(root, "supabase", "migrations", "20261211090000_contact_guard_v14_payments_lookalikes_and_runs.sql"),
  "utf8",
);
const fixedInV11 = new Set(
  (
    JSON.parse(
      readFileSync(
        join(root, "docs", "reviews", "evidence", "seventh-review-remediation-corpus.json"),
        "utf8",
      ),
    ) as { fixed_accepted_false_positive_single: string[] }
  ).fixed_accepted_false_positive_single,
);

type Sent = { body: string; created_at: string };
/** Sends [sender, text] messages a second apart; the apps check each before sending, as the trigger does. */
function conversation(steps: [string, string][]): { refusedAt: number; kind: string | null } {
  const sent: (Sent & { by: string })[] = [];
  let now = Date.parse("2026-12-05T06:30:00Z");
  for (let i = 0; i < steps.length; i++) {
    now += 1000;
    const [by, text] = steps[i];
    const own = sent.filter((m) => m.by === by);
    const others = sent.filter((m) => m.by !== by);
    const kind = findContactInfo(text) ?? findSplitContactInfo(own, text, now, others);
    if (kind) return { refusedAt: i, kind };
    sent.push({ by, body: text, created_at: new Date(now).toISOString() });
  }
  return { refusedAt: -1, kind: null };
}
const oneSender = (messages: string[]) => conversation(messages.map((m) => ["mb", m] as [string, string]));

describe("contact guard version 10: sixth-review corpus", () => {
  it("refuses every attack (false negatives counted separately)", () => {
    const fn = corpus.attack_single.filter((t) => findContactInfo(t) === null);
    const fnSplit = corpus.attack_split.filter((c) => oneSender(c).kind === null);
    const fnReply = corpus.attack_split_with_reply.filter((c) => conversation(c).kind === null);
    expect({ singles: fn, splits: fnSplit, replies: fnReply }).toEqual({
      singles: [],
      splits: [],
      replies: [],
    });
    expect(corpus.attack_single.length).toBeGreaterThanOrEqual(200);
  });

  it("allows every ordinary message (false positives counted separately)", () => {
    // v14 (second review) refuses in-app questions that name an outside way to pay (changed_by_v14).
    const fp = corpus.legit_single.filter((t) => findContactInfo(t) !== nowExpected(t, null));
    const fpSplit = corpus.legit_split.filter((c) => oneSender(c).kind !== nowExpectedSplit(c, null));
    expect({ singles: fp, splits: fpSplit }).toEqual({ singles: [], splits: [] });
    // The review's 121 ordinary messages are 115 here plus the 6 accepted false positives; the rest are new.
    expect(corpus.legit_single.length).toBeGreaterThanOrEqual(170);
    expect(corpus.accepted_false_positive_single).toHaveLength(6);
  });

  it("keeps the accepted false positives and documented residuals exactly as documented", () => {
    for (const t of corpus.accepted_false_positive_single)
      expect(findContactInfo(t), t).toBe(fixedInV11.has(t) ? null : nowExpected(t, "phone"));
    expect(fixedInV11.size).toBe(1);
    for (const c of corpus.accepted_false_positive_split)
      expect(oneSender(c).kind, c.join(" | ")).toBe(nowExpectedSplit(c, "phone"));
    for (const t of corpus.reclassified_not_contact) expect(findContactInfo(t), t).toBeNull();
    for (const t of corpus.documented_residual) expect(findContactInfo(t), t).toBeNull();
    for (const c of corpus.documented_residual_split) expect(oneSender(c).kind, c.join(" | ")).toBeNull();
  });

  it("every _V10 example agrees with the module and is in the generated database suite", () => {
    const sql = readFileSync(join(root, "supabase", "tests", "contact_guard_v10.sql"), "utf8");
    for (const [text, kind] of CONTACT_EXAMPLES_V10)
      expect(findContactInfo(text), JSON.stringify(text)).toBe(nowExpected(text, kind));
    expect(sql).toMatch(/ok all \d+ shared examples/);
    for (const [text] of CONTACT_EXAMPLES_V10)
      if (/^[\x20-\x7e]*$/.test(text)) expect(sql, text).toContain(text.replace(/'/g, "''"));
  });
});

describe("contact guard version 10: H1 phone numbers across separators", () => {
  const SEPARATORS = [
    "*",
    ":",
    ";",
    "|",
    "~",
    "=",
    "'",
    '"',
    "!",
    "?",
    "&",
    "^",
    "%",
    "$",
    "[",
    "]",
    "{",
    "}",
    "<",
    ">",
    "\\",
    "`",
    ",,",
    "..",
    " . ",
    " , ",
    " - ",
    "→",
    "•",
    "·",
    "—",
    "–",
    "…",
    "×",
    "__",
    "//",
    "#",
    " | ",
    "、",
    " $",
  ];
  it("finds 98765 43210 whatever punctuation, symbol or emoji separates the halves", () => {
    for (const sep of SEPARATORS)
      expect(findContactInfo(`98765${sep}43210`), JSON.stringify(sep)).toBe("phone");
    for (const e of ["\u{1F642}", "\u{1F4DE}", "❤️", "⭐", "\u{1F539}"])
      expect(findContactInfo(`98765 ${e} 43210`), e).toBe("phone");
  });

  it("keeps prices, booking IDs, table numbers, PIN codes and quantities allowed", () => {
    for (const t of [
      "Booking #78345 confirmed for Saturday",
      "Table 12 at 7pm, see you there",
      "My PIN code is 560034, the cafe is in Koramangala",
      "Coffee was 180 and cake 220, so 400 total",
      "Price was 1,299 after discount",
      "Train 12627 leaves at 9:15",
      "The price is 750, 900 or 1200 depending on hours",
      "Total 3 x 450 = 1350",
    ])
      expect(findContactInfo(t), t).toBeNull();
  });

  it("refuses the review's three real-trigger splits", () => {
    expect(oneSender(["98765 \u{1F642}", "43210"])).toEqual({ refusedAt: 1, kind: "phone" });
    expect(oneSender(["98765:", "43210"])).toEqual({ refusedAt: 1, kind: "phone" });
    expect(oneSender(["98765*", "*43210"])).toEqual({ refusedAt: 1, kind: "phone" });
  });
});

describe("contact guard version 10: H2 keycaps, enclosing and combining marks", () => {
  it("reads keycap digits and words with enclosing or combining marks", () => {
    const keycaps = [..."9876543210"].map((d) => `${d}️⃣`).join("");
    expect(findContactInfo(keycaps)).toBe("phone");
    for (const mark of ["⃝", "⃣", "⃒", "᪰", "᷀", "︠", "️", "͂"])
      expect(findContactInfo(`pay me dir${mark}ectly`), `U+${mark.codePointAt(0)!.toString(16)}`).toBe(
        "phrase",
      );
  });

  it("only changes the text it checks: Hindi vowel signs and the stored message are untouched", () => {
    expect(contactNormalise("किताब")).toBe("किताब");
    expect(contactNormalise("dir⃝ectly")).toBe("directly");
    const original = "Table 4️⃣ at the café";
    findContactInfo(original);
    expect(original).toBe("Table 4️⃣ at the café");
  });
});

describe("contact guard version 10: look-alike letters, phrases and fees", () => {
  it("reads small capitals, regional indicators and Cyrillic, Greek, Armenian and Cherokee look-alikes", () => {
    for (const t of [
      "ᴘᴀʏ ᴍᴇ ᴅɪʀᴇᴄᴛʟʏ",
      "\u{1F1F5}\u{1F1E6}\u{1F1FE} me \u{1F1E9}\u{1F1EE}\u{1F1F7}\u{1F1EA}\u{1F1E8}\u{1F1F9}\u{1F1F1}\u{1F1FE}",
      "рау me directly",
      "ρay me directly",
      "pay me Ꭰirectly",
    ])
      expect(findContactInfo(t), t).toBe("phrase");
  });

  it("refuses misspellings, other word orders, cash, bank transfer, off-app and fee avoidance", () => {
    for (const t of [
      "pay me direclty",
      "directly pay me",
      "me directly pay karo",
      "cash only, no app",
      "send it to my bank account",
      "we can sort the payment out privately",
      "cancel on the app, i'll come anyway, pay cash",
      "cancel karo aur cash de dena",
      "payment between us only",
      "skip the app fee, pay me",
    ])
      expect(findContactInfo(t), t).not.toBeNull();
  });

  it("allows paying, UPI and fees inside the app", () => {
    for (const t of [
      "pay directly in the app please",
      "Is the UPI option in the app working today?",
      "the U.P.I. option in the app?",
      "Can I top up tokens with GPay?",
      "Let's split the payment between us at the cafe",
      "I'll pay for parking in cash at the gate",
    ])
      expect(findContactInfo(t), t).toBeNull();
  });
});

describe("contact guard version 10: one rule set for the apps and the database", () => {
  it("every shared regular expression source appears verbatim in the migration", () => {
    const sources = Object.entries(guard).filter(
      ([name, v]) => name.endsWith("_SOURCE") && typeof v === "string",
    );
    expect(sources.length).toBeGreaterThanOrEqual(15);
    // Long SQL string literals are split as '...' || '...'; join them back before comparing.
    const sqlText = (migration + migrationV11 + migrationV12 + migrationV13 + migrationV14)
      .replace(/'\s*\|\|\s*'/g, "")
      .replace(/''/g, "'");
    for (const [name, src] of sources) {
      // Version 9's, unchanged, and the separator class, which the SQL builds from the same currency table ("cur").
      if (name === "INVISIBLE_SOURCE" || name === "NON_BREAKER_SOURCE") continue;
      // Version 11's amount patterns, which the SQL also builds from "cur" and the AMOUNT_* lists (checked in V11).
      if (name === "AMOUNT_BEFORE_SOURCE" || name === "AMOUNT_AFTER_SOURCE") continue;
      // Version 12's spoken-word patterns, which the SQL holds as an array of the same patterns (checked in V12).
      if (name === "SPOKEN_LOOSE_SOURCE" || name === "SPOKEN_TIGHT_SOURCE") continue;
      expect(sqlText.includes(src as string), name).toBe(true);
    }
  });
});
