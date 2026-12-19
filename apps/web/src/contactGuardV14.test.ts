import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as guard from "./contactGuard";
import {
  CONTACT_EXAMPLES_V14,
  contactInfoJoined,
  contactNormalise,
  findContactInfo,
  letterDigits,
  MESSAGE_BOUNDARY,
  paymentRefused,
  runPhone,
} from "./contactGuard";
import { CAPITAL_FROM, CAPITAL_TO, LOWER_FROM, LOWER_TO } from "./contactCapitals";
import { CHANGED_BY_V14, CHANGED_SPLIT_BY_V14, nowExpected } from "./contactGuardChanges.testutil";
import { V14_CASES } from "./contactGuardV14Cases";
import { SYMBOL_CLASS } from "./contactEmoji";

// Contact guard version 14 (the review of v13 5d845aa: findings N1-N11, and payment that leaves RentMate). The website
// and the Android app share this module; the database runs the same rules (migration 20261211090000, checked below and
// decision by decision by supabase/tests/contact_guard_v14.sql).
const root = join(__dirname, "..", "..", "..");
const read = (p: string) => readFileSync(join(root, p), "utf8");
const migration = read(
  "supabase/migrations/20261211090000_contact_guard_v14_payments_lookalikes_and_runs.sql",
);
const rollback = read("docs/rollback/20261211_contact_guard_v14.rollback.sql");
const evidence = (f: string) => JSON.parse(read(`docs/reviews/evidence/${f}`));
const C13 = evidence("ninth-review-v13-corpus.json");
const HOLDOUT = (evidence("ninth-review-holdout-price-lists.json") as { price_lists: string[] }).price_lists;

describe("contact guard version 14: every finding, reproduced and fixed", () => {
  for (const grp of V14_CASES)
    it(`${grp.id}: ${grp.finding}`, () => {
      expect({
        missed: grp.block.filter((t) => contactInfoJoined(t, true) === null),
        refused: grp.allow.filter((t) => contactInfoJoined(t, true) !== null),
      }).toEqual({ missed: [], refused: [] });
    });

  it("N11: capitals that look like Latin letters are read as them, before lower case", () => {
    expect(contactNormalise("WΗΑΤЅΑΡΡ ΚΑRΟ")).toBe("whatsapp karo");
    expect(contactNormalise("ΡΑΥΤΜ")).toBe("paytm");
    expect(contactNormalise("ΙΝЅΤΑ")).toBe("insta");
    // Ordinary Greek and Cyrillic text is lower-cased, never refused.
    expect(findContactInfo("Москва красивая")).toBeNull();
  });

  it("N11: lower case comes from one fixed table, so the database's locale cannot change a decision", () => {
    const from = Array.from(LOWER_FROM);
    const to = Array.from(LOWER_TO);
    expect(from.length).toBe(to.length);
    expect(from.length).toBeGreaterThan(900);
    // Every pair is a real single-character lower case, and no target is itself lower-cased again.
    for (let i = 0; i < from.length; i++) expect(from[i].toLowerCase(), from[i]).toBe(to[i]);
    expect(to.filter((c) => from.includes(c))).toEqual([]);
    expect(Array.from(CAPITAL_FROM).length).toBe(CAPITAL_TO.length);
    expect(CAPITAL_TO).toMatch(/^[a-z]+$/);
    // The database lower-cases ASCII under the C collation and everything else with the same table.
    expect(migration).toContain('lower(t collate "C")');
    expect(migration).not.toMatch(/t := lower\(normalize/);
  });

  it("N7: letters for digits at the edges of digit groups", () => {
    expect(letterDigits("98 76 54 32 lo")).toBe("98 76 54 32 10");
    expect(letterDigits("98 76 54 32 1o")).toBe("98 76 54 32 10");
    expect(letterDigits("call me lol")).toBe("call me lol");
    expect(letterDigits("hello world 9")).toBe("hello world 9");
  });

  it("N1: counts and times inside a number; rate tables and booking summaries stay allowed", () => {
    expect(runPhone("98765 4 hours 3210")).toBe(true);
    expect(runPhone("98765 1 night 43210")).toBe(true);
    expect(runPhone("6740 for 1 hour, 1120 for 2 hours, 7860 for 3 hours")).toBe(false);
    // After the second review: a rate table's prices go up with the counts ("Rs 8029, 3 people, Rs 1507, 9 hours"
    // hid a number); falling prices are read as a number.
    expect(runPhone("975 for 1 hour, 245 for 2 hours, 60 for 3 hours")).toBe(true);
    expect(runPhone("999 for 1 hour, 1899 for 2 hours, 2699 for 3 hours")).toBe(false);
    expect(runPhone("rs 8029, 3 people, rs 1507, 9 hours")).toBe(true);
    // After the independent review of v14: a booking summary's other groups must be plausible amounts; this one's
    // digits form a mobile number and it cannot be told apart from "booking 98765, 4 hours, 3210 coins".
    expect(runPhone("booking 78345, 2 hours, 1500 tokens")).toBe(true);
    expect(runPhone("booking 98765, 4 hours, 3210 coins")).toBe(true);
    expect(runPhone("rs 1500 for 2 hours, rs 2800 for 4 hours")).toBe(false);
    expect(
      runPhone("9 people 8 people 7 people 6 people 5 people 4 people 3 people 2 people 1 people 0 people"),
    ).toBe(true);
  });

  it("N8/N9: v13's reading across messages is kept whole (the narrower v14 rule let chatty splits through)", () => {
    const B = MESSAGE_BOUNDARY;
    expect(contactInfoJoined(`${"lovely evening at the cafe ".repeat(5)}98765${B}43210`)).toBe("phone");
    // Second review, follow-up: four chatty messages of 3, 3, 2 and 2 digits; percent labels.
    expect(
      contactInfoJoined(
        `dinner at 825 was lovely${B}cab was 850 minutes away${B}ate 27 momos lol${B}slept at 92 past midnight`,
      ),
    ).toBe("phone");
    expect(contactInfoJoined(`battery 82585% lol${B}steps 02792 today`)).toBe("phone");
    // The trade-off: an ordinary chat whose numbers line up as a mobile number is refused, as in v13.
    expect(contactInfoJoined(`parking costs 60${B}the bill was 1450${B}seat 71${B}parking costs 60`)).toBe(
      "phone",
    );
  });

  it("N5/N6: payment that leaves RentMate, and the in-app questions that stay allowed", () => {
    for (const t of [
      "cash chahiye",
      "paypal kar dena",
      "imps kar dunga, app chal nahi raha",
      "scan my qr code to pay",
      // After the second review no in-app question exempts naming an outside way to pay.
      "does the app accept paypal?",
    ])
      expect(paymentRefused(contactNormalise(t)), t).toBe(true);
    for (const t of ["thoda cash rakh lena auto ke liye", "kash tum yahan hote"])
      expect(paymentRefused(contactNormalise(t)), t).toBe(false);
  });
});

describe("contact guard version 14: the independent review's findings", () => {
  it("naming an outside way to pay is refused even in an in-app question (second review)", () => {
    for (const t of [
      "neft app",
      "paypal se de dunga, tokens nahi hain mere paas",
      "venmo works, see my profile",
      "i'll pay at the venue, the app can stay for chat",
      "is neft possible in the app, the beneficiary is rahul verma sbi andheri",
      "does the app accept paypal?",
    ])
      expect(paymentRefused(contactNormalise(t)), t).toBe(true);
    for (const t of ["i'll pay in the app when we meet", "can i pay for the booking with tokens?"])
      expect(paymentRefused(contactNormalise(t)), t).toBe(false);
  });

  it("reads Devanagari payment words in Latin letters, and leaves number words to the number readings", () => {
    expect(contactNormalise("कैश दे दूंगा")).toBe("cash de dunga");
    // The danda ends a word like a full stop (second review).
    expect(contactNormalise("कैश दे दूंगा।")).toBe("cash de dunga.");
    expect(contactNormalise("मेरा नंबर दो")).toBe("mera number दो");
    for (const [w] of guard.DEVANAGARI_NUMBER_WORDS)
      for (const x of w.split("|")) expect(contactNormalise(x), x).toBe(x);
  });

  it("the split check takes time in proportion to the word, and accepts what SPLIT_ALL_SOURCE accepts", () => {
    const re = new RegExp(guard.SPLIT_ALL_SOURCE);
    for (const t of [
      "nineeight",
      "ninetyeight",
      "saaaat",
      "naunau",
      "sevenx",
      "hello",
      "ekdo",
      "tiiinnn",
      "zzz",
    ])
      expect(guard.splitAll(t), t).toBe(re.test(t));
    // "saaaaaaat" eight times took about an hour in v14 before the review (the regular expression backtracks).
    const t0 = performance.now();
    findContactInfo(`hi ${"saaaaaaat".repeat(8)}x`);
    findContactInfo(`hi ${"seeeeeeven".repeat(12)}x ${"nooooo".repeat(15)}y`);
    expect(performance.now() - t0).toBeLessThan(2000);
  });
});

describe("contact guard version 14: measured rates (docs/CONTACT_FILTER_POLICY.md)", () => {
  const refusedConversation = (c: string[]) =>
    c.some((_, i) => contactInfoJoined(c.slice(0, i + 1).join(MESSAGE_BOUNDARY), true) !== null);
  it("pins the refusal rates on the v13 corpora and the independent hold-out lists", () => {
    expect(HOLDOUT.filter((t) => findContactInfo(t) !== null).length).toBe(49);
    expect(C13.price_lists.filter((t: string) => findContactInfo(t) !== null).length).toBe(502);
    expect(C13.benign_numbers.filter((t: string) => findContactInfo(t) !== null).length).toBe(10);
    expect(C13.benign_conversations.filter(refusedConversation).length).toBe(79);
    expect(C13.split_attacks.filter((c: string[]) => !refusedConversation(c))).toEqual([]);
    expect(C13.bank_attacks.filter((t: string) => findContactInfo(t) === null)).toEqual([]);
    expect(C13.cash_attacks.filter((t: string) => findContactInfo(t) === null)).toEqual([]);
    // In-app questions naming a bank transfer are refused on purpose after the second review (changed_by_v14).
    expect(C13.bank_benign.filter((t: string) => findContactInfo(t) !== nowExpected(t, null))).toEqual([]);
    expect(C13.decoy_attacks.filter((t: string) => findContactInfo(t) === null).length).toBe(153);
  });

  it("lists every decision on the earlier corpora that version 14 changed, and each holds", () => {
    expect(Object.keys(CHANGED_BY_V14).length).toBe(616);
    for (const [t, k] of Object.entries(CHANGED_BY_V14)) expect(findContactInfo(t), t).toBe(k);
    for (const [key, k] of Object.entries(CHANGED_SPLIT_BY_V14))
      expect(refusedConversation(key.split(" | ")) ? k !== null : k === null, key).toBe(true);
  });
});

describe("contact guard version 14: one rule set for the apps and the database", () => {
  const sources = [
    "LABEL_AFTER_SOURCE",
    "RUN_AMOUNT_AFTER_SOURCE",
    "RUN_AMOUNT_BEFORE_SOURCE",
    "FRAGMENT_FILLER_SOURCE",
    "SHARING_CUE_SOURCE",
    "EDGE_GAP_SOURCE",
    "LETTER_DIGIT_TOKEN_SOURCE",
    "LETTER_ONLY_TOKEN_SOURCE",
    "SPLIT_ALL_SOURCE",
    "APP_TROUBLE_SOURCE",
    "PAY_SERVICE_SOURCE",
    "PAY_QR_SOURCE",
    "PAY_CRYPTO_SOURCE",
    "PAY_IN_PERSON_SOURCE",
    "CASH_V14_SOURCE",
    "ACCOUNT_DIRECT_SOURCE",
    // After the independent reviews of v14.
    "PAY_IN_APP_ONLY_SOURCE",
    "HANDOVER_SOURCE",
    "DIVERT_SOURCE",
    "PAY_WORD_SOURCE",
    "PAY_BYPASS_SOURCE",
    "ROUND_TWO_SOURCE",
    "COUNT_AFTER_V14_SOURCE",
  ] as const;
  // The migration splits long literals into concatenated 100-character pieces; joined back they are the source.
  const sqlText = migration.replace(/'\n\s*\|\| '/g, "").replace(/''/g, "'");

  it("every v14 regular expression appears verbatim in the migration", () => {
    for (const name of sources) {
      const src = (guard as unknown as Record<string, string>)[name];
      expect(typeof src, name).toBe("string");
      expect(sqlText.includes(src), name).toBe(true);
    }
    expect(migration).toContain(`frag_groups int := ${guard.RUN_FRAGMENT_GROUPS};`);
    expect(migration).toContain(`frag_words int := ${guard.RUN_FRAGMENT_WORDS};`);
    // The Devanagari payment words, in the same order (each entry quoted as in the SQL array).
    const devanagari = guard.DEVANAGARI_LATIN.map(([w]) => `'${w}'`).join(", ");
    expect(migration).toContain(`dl_k text[] := array[${devanagari}];`);
  });

  it("the generated tables are up to date", () => {
    const before = read("apps/web/src/contactCapitals.ts");
    execFileSync("python3", ["scripts/gen-contact-capitals.py"], { cwd: root });
    expect(read("apps/web/src/contactCapitals.ts")).toBe(before);
  });

  it("every _V14 example agrees with the module and is in the generated database suite", () => {
    const sql = read("supabase/tests/contact_guard_v14.sql");
    expect(CONTACT_EXAMPLES_V14.length).toBeGreaterThanOrEqual(120);
    for (const [text, kind] of CONTACT_EXAMPLES_V14)
      expect(findContactInfo(text), JSON.stringify(text)).toBe(kind);
    expect(sql).toMatch(/ok all \d+ shared examples/);
    for (const [text] of CONTACT_EXAMPLES_V14)
      if (/^[\x20-\x7e]*$/.test(text)) expect(sql, text).toContain(text.replace(/'/g, "''"));
    for (const f of ["test-db.mjs", "test-db-postgres.sh", "test-rollback.mjs"])
      expect(read(`scripts/${f}`), f).toContain("contact_guard_v14.sql");
    expect(read("scripts/test-rollback.mjs")).toContain(
      "docs/rollback/20261211_contact_guard_v14.rollback.sql",
    );
  });

  it("the generated symbol class holds only non-ASCII emoji, symbols and punctuation, as one bracket expression", () => {
    expect(SYMBOL_CLASS.startsWith("[") && SYMBOL_CLASS.endsWith("]")).toBe(true);
    for (const c of Array.from(SYMBOL_CLASS.slice(1, -1).replace(/-/g, ""))) {
      const cp = c.codePointAt(0) ?? 0;
      expect(cp >= 0x80 && cp !== 0xb7 && cp !== 0x2022 && !/\p{Sc}/u.test(c), c).toBe(true);
      expect(
        /[\p{Extended_Pictographic}\p{So}\p{Sm}\p{Sk}\p{P}]/u.test(c) || (cp >= 0x1f3fb && cp <= 0x1f3ff),
        c,
      ).toBe(true);
    }
    const re = new RegExp(SYMBOL_CLASS, "u");
    for (const c of ["🌹", "★", "♡", "✓", "™", "→", "…", "🏻"]) expect(re.test(c), c).toBe(true);
    for (const c of ["a", "1", "@", ".", "₹", "·", "•"]) expect(re.test(c), c).toBe(false);
  });

  it("the rollback restores version 13's functions and drops only the v14 helpers", () => {
    for (const f of [
      "contact_normalise",
      "contact_run_phone",
      "contact_split_numbers",
      "contact_decode_numbers",
      "contact_has_phone_reading",
      "contact_rules",
    ])
      expect(rollback, f).toContain(`create or replace function private.${f}(`);
    // The v14 helpers, by name, and nothing else.
    expect(rollback.match(/^drop function private\.[a-z_]+/gm)).toEqual([
      "drop function private.contact_payment_refused",
      "drop function private.contact_runs_find",
      "drop function private.contact_letter_digits",
    ]);
    expect(rollback).toMatch(/^begin;$/m);
    expect(rollback).toMatch(/^commit;$/m);
    expect(rollback).not.toMatch(/drop table|delete from|truncate/i);
  });
});
