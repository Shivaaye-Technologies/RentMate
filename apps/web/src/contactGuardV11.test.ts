import { readFileSync } from "node:fs";
import { join } from "node:path";
import { nowExpected, nowExpectedSplit } from "./contactGuardChanges.testutil";
import { describe, expect, it } from "vitest";
import * as guard from "./contactGuard";
import {
  AMOUNT_LABELS,
  AMOUNT_UNITS,
  CONTACT_EXAMPLES_V11,
  SPLIT_LOOKBACK,
  contactNormalise,
  findContactInfo,
  findSplitContactInfo,
  splitTail,
} from "./contactGuard";
import { LOOKALIKE_FROM, LOOKALIKE_TO } from "./contactLookalikes";

// Contact guard version 11 (seventh independent review of 529f90c). The website and the Android app share this module;
// the database runs the same rules (checked below) and supabase/tests/contact_guard_v11.sql sends CONTACT_EXAMPLES_V11
// through the real chat trigger.
const root = join(__dirname, "..", "..", "..");
const corpus = JSON.parse(
  readFileSync(join(root, "docs", "reviews", "evidence", "seventh-review-remediation-corpus.json"), "utf8"),
) as {
  attack_single: string[];
  legit_single: string[];
  attack_split: string[][];
  legit_split: string[][];
  fixed_accepted_false_positive_single: string[];
  accepted_false_positive_single: string[];
  accepted_false_positive_split: string[][];
  documented_residual: string[];
};
const migration = readFileSync(
  join(root, "supabase", "migrations", "20261207120000_contact_guard_v11_windows_and_lookalikes.sql"),
  "utf8",
);
const rollback = readFileSync(
  join(root, "docs", "rollback", "20261207_contact_guard_v11.rollback.sql"),
  "utf8",
);
/** The migration with its '...' || '...' string pieces joined and '' read as '. */
const migrationV12 = readFileSync(
  join(root, "supabase", "migrations", "20261207190000_contact_guard_v12_bank_prices_and_spellings.sql"),
  "utf8",
);
/** v11's rules as they stand now: v12 changed some of them again (contactGuardV12.test.ts checks those). */
const sqlTextNow = (migration + migrationV12).replace(/'\s*\|\|\s*'/g, "").replace(/''/g, "'");
const sqlText = migration.replace(/'\s*\|\|\s*'/g, "").replace(/''/g, "'");

type Sent = { body: string; created_at: string; by: string };
function conversation(steps: [string, string][]): { refusedAt: number; kind: string | null } {
  const sent: Sent[] = [];
  let now = Date.parse("2026-12-07T06:30:00Z");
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

describe("contact guard version 11: seventh-review corpus", () => {
  it("refuses every attack and allows every ordinary message", () => {
    expect({
      missed: corpus.attack_single.filter((t) => findContactInfo(t) === null),
      missedSplits: corpus.attack_split.filter((c) => oneSender(c).kind === null),
      refused: corpus.legit_single.filter((t) => findContactInfo(t) !== nowExpected(t, null)),
      refusedSplits: corpus.legit_split.filter((c) => oneSender(c).kind !== nowExpectedSplit(c, null)),
    }).toEqual({ missed: [], missedSplits: [], refused: [], refusedSplits: [] });
    expect(corpus.attack_single.length).toBeGreaterThanOrEqual(25);
    expect(corpus.legit_single.length).toBeGreaterThanOrEqual(35);
  });

  it("keeps the fixed, accepted and residual lists exactly as documented", () => {
    for (const t of corpus.fixed_accepted_false_positive_single)
      expect(findContactInfo(t), t).toBe(nowExpected(t, null));
    for (const t of corpus.accepted_false_positive_single)
      expect(findContactInfo(t), t).toBe(nowExpected(t, "phone"));
    for (const c of corpus.accepted_false_positive_split)
      expect(oneSender(c).kind, c.join(" | ")).toBe(nowExpectedSplit(c, "phone"));
    for (const t of corpus.documented_residual) expect(findContactInfo(t), t).toBe(nowExpected(t, null));
  });

  it("refuses each split attack at its last message, as a phone number", () => {
    for (const c of corpus.attack_split)
      expect(oneSender(c), c.join(" | ")).toEqual({ refusedAt: c.length - 1, kind: "phone" });
  });

  it("every _V11 example agrees with the module and is in the generated database suite", () => {
    const sql = readFileSync(join(root, "supabase", "tests", "contact_guard_v11.sql"), "utf8");
    for (const [text, kind] of CONTACT_EXAMPLES_V11)
      expect(findContactInfo(text), JSON.stringify(text)).toBe(nowExpected(text, kind));
    expect(sql).toMatch(/ok all \d+ shared examples/);
    for (const [text] of CONTACT_EXAMPLES_V11)
      if (/^[\x20-\x7e]*$/.test(text)) expect(sql, text).toContain(text.replace(/'/g, "''"));
  });
});

describe("contact guard version 11: numbers written across words, letters and spoken digits", () => {
  it("reads digit groups within the window whatever is between them", () => {
    for (const t of [
      "98765x43210",
      "98765 hello how are 43210",
      "first part 98765 and the rest is 43210 ok",
      "987 then 654 then 3210",
      "pls note 98 765 then after lunch 43210",
    ])
      expect(findContactInfo(t), t).toBe("phone");
    // Beyond the window (v12: two halves of four or more digits up to 120 characters apart), or with stray single
    // digits only, the groups are not joined.
    // v13 reads groups however far apart (contactGuardV13.test.ts).
    const far = `98765 ${"and then some more words ".repeat(5)}43210`;
    expect(findContactInfo(far)).toBe(nowExpected(far, null));
    expect(findContactInfo("Table 12 at 7pm, coffee 180, cake 220, 400 total")).toBeNull();
  });

  it("reads spoken digits next to written ones, glued or spaced, with the Hindi digit words", () => {
    for (const t of ["nine 8 seven 6 five 4 three 2 one 0", "nine8765four3210", "98765 four 3 two 1 0"])
      expect(findContactInfo(t), t).toBe("phone");
    expect(findContactInfo("nau do aath saat chhe do paanch char teen do")).toBe("phone");
    expect(findContactInfo("nine eight seven six chaar three two one zero five")).toBe("phone");
    // "do", "teen" and "char" are ordinary words away from digits.
    for (const t of ["do 2 coffees and one tea please", "teen patti tonight?", "char baje milte hain"])
      expect(findContactInfo(t), t).toBeNull();
  });

  it("does not let a list of amounts end a number at a separator", () => {
    for (const t of [
      "Prices are 700 800 900 1000",
      "Options: 750 / 900 / 1200 / 1500",
      "Bill: 650 + 900 + 1200 = 2750",
    ])
      expect(findContactInfo(t), t).toBeNull();
    // A real number next to stray digits is still found (version 9's cases).
    for (const t of ["at 7 9876543210", "9876543210 5", "9876543210 25 times", "+91 98765 43210"])
      expect(findContactInfo(t), t).toBe("phone");
  });
});

describe("contact guard version 11: look-alike letters", () => {
  it("reads Latin letters with strokes and hooks, insular and Armenian look-alikes", () => {
    for (const t of [
      "pay me đirectly",
      "pay me ɗirectly",
      "pay me direcŧly",
      "pay me ꝺirectly",
      "pay me ժirectly",
    ])
      expect(findContactInfo(t), t).toBe("phrase");
    expect(contactNormalise("đɗŧꝺժɏ")).toBe("ddtddy");
  });

  it("keeps Hindi, Arabic and Hebrew text as written", () => {
    for (const t of ["किताब", "مرحبا", "שלום"]) expect(contactNormalise(t)).toBe(t);
  });

  it("is one table, the same code points in the same order in the app and the database", () => {
    expect(Array.from(LOOKALIKE_FROM)).toHaveLength(Array.from(LOOKALIKE_TO).length);
    expect(LOOKALIKE_TO).toMatch(/^[a-z0-9]+$/);
    const block = migration.slice(
      migration.indexOf("-- LOOKALIKES:BEGIN"),
      migration.indexOf("-- LOOKALIKES:END"),
    );
    const [fromSql, toSql] = block
      .slice(block.indexOf("translate(t,") + "translate(t,".length)
      .split(/,\n/)
      .slice(0, 2);
    const decoded = Array.from(fromSql.matchAll(/U&'([^']*)'/g), (m) =>
      m[1].replace(/\\\+([0-9A-F]{6})|\\([0-9A-F]{4})/g, (_x, a: string, b: string) =>
        String.fromCodePoint(parseInt(a ?? b, 16)),
      ),
    ).join("");
    const to = Array.from(toSql.matchAll(/'([^']*)'/g), (m) => m[1]).join("");
    expect(decoded).toBe(LOOKALIKE_FROM);
    expect(to).toBe(LOOKALIKE_TO);
  });
});

describe("contact guard version 11: fewer false refusals", () => {
  it("allows a bank account mentioned, needing cash, price lists and booking summaries", () => {
    for (const t of corpus.legit_single) expect(findContactInfo(t), t).toBe(nowExpected(t, null));
  });

  it("still refuses a transfer to a person, asking for someone's account and cash from the other person", () => {
    for (const t of [
      "send it to my bank account",
      "what's your bank account?",
      "share your bank account",
      "transfer to my account directly",
      "i need the payment in cash",
      "we need cash from you",
      "we only accept cash",
    ])
      expect(findContactInfo(t), t).not.toBeNull();
  });
});

describe("contact guard version 11: bounded split check", () => {
  it("reads at most SPLIT_LOOKBACK characters of each earlier message, from a word start", () => {
    expect(SPLIT_LOOKBACK).toBe(200);
    expect(splitTail("short")).toBe("short");
    const long = `${"word ".repeat(60)}98765`;
    expect(Array.from(splitTail(long)).length).toBeLessThanOrEqual(200);
    expect(splitTail(long).endsWith("98765")).toBe(true);
    expect(splitTail(long)).toMatch(/^word /);
  });

  it("still joins a number split at the end of a long message, not one at its start", () => {
    const filler = "lovely evening at the cafe ".repeat(22);
    expect(oneSender([`${filler}98765`, "43210"])).toEqual({ refusedAt: 1, kind: "phone" });
    expect(oneSender([`98765 ${filler}`, "43210 is my table number"]).kind).toBeNull();
  });

  it("keeps the work per message bounded for long conversations", () => {
    const long = Array.from({ length: 5 }, (_, i) => ({
      body: `${"x".repeat(1990)} ${i}`,
      created_at: new Date(Date.parse("2026-12-07T06:30:00Z") + i * 1000).toISOString(),
    }));
    const t0 = performance.now();
    findSplitContactInfo(long, "y".repeat(1999), Date.parse("2026-12-07T06:31:00Z"));
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe("contact guard version 11: one rule set for the apps and the database", () => {
  it("every rule version 11 changed or added appears verbatim in the v11 migration", () => {
    const changed = [
      "MOBILE_SOURCE",
      "LANDLINE_SOURCE",
      "SPOKEN_RUN_SOURCE",
      "SPOKEN_NEAR_DIGIT_SOURCE",
      "LETTER_BETWEEN_DIGITS_SOURCE",
      "WINDOW_MOBILE_SOURCE",
      "ROUND_AMOUNT_SOURCE",
      "FEE_AVOIDANCE_SOURCE",
      "BANK_SOURCE",
      "BANK_WEAK_SOURCE",
      "BANK_PERSONAL_SOURCE",
      "BANK_IN_APP_SOURCE",
    ] as const;
    for (const name of changed) {
      const src = (guard as unknown as Record<string, string>)[name];
      expect(typeof src, name).toBe("string");
      expect(sqlTextNow.includes(src), name).toBe(true);
    }
    expect(sqlTextNow).toContain(`(^|[^a-z])(${AMOUNT_LABELS}))[ .:#-]*$`);
    expect(sqlTextNow).toContain(`(${AMOUNT_UNITS})(?![a-z])|/-)`);
    for (const [words, digit] of guard.SPOKEN_WORD_SOURCES)
      expect(sqlText, words).toContain(`'(^|[^a-z])(${words})(?![a-z])', '\\1${digit}'`);
    expect(sqlText).toContain(`exit when g_end[j] - g_start[i] > ${guard.WINDOW_CHARS};`);
    // v11's own limit of four groups (version 12 raised it to five; contactGuardV12.test.ts checks that).
    expect(sqlText).toContain("least(n, i + 3)");
    expect(migration).toContain(`length(coalesce(p_body, '')) <= ${SPLIT_LOOKBACK}`);
    expect(migration).toContain(`right(p_body, ${SPLIT_LOOKBACK})`);
  });

  it("is re-runnable and its rollback restores version 10 and drops only v11's helpers", () => {
    expect(migration).not.toMatch(/^create function/m);
    expect(rollback.match(/^drop function [^;]+;/gm)).toEqual([
      "drop function private.contact_window_phone(text);",
      "drop function private.contact_split_tail(text);",
    ]);
    const v10 = readFileSync(
      join(root, "supabase", "migrations", "20261205180000_contact_guard_v10_separators_and_lookalikes.sql"),
      "utf8",
    );
    expect(v10).not.toMatch(/^create function/m);
    for (const fn of ["contact_normalise", "contact_has_phone", "contact_rules"]) {
      const body = (text: string) => {
        const start = text.indexOf(`function private.${fn}(`);
        return text.slice(start, text.indexOf("\n$$;", start));
      };
      expect(body(rollback), fn).toBe(body(v10));
    }
  });
});
