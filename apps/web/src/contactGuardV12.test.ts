import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import * as guard from "./contactGuard";
import {
  CONTACT_EXAMPLES_V12,
  SPOKEN_LOOSE,
  decodeSpokenTokens,
  findContactInfo,
  findSplitContactInfo,
  maskPriceRuns,
} from "./contactGuard";
import { CHANGED_BY_V12, nowExpected } from "./contactGuardChanges.testutil";

// Contact guard version 12 (eighth independent review of 1218fd1). The website and the Android app share this module;
// the database runs the same rules (checked below, and decision by decision by supabase/tests/contact_guard_v12.sql).
const root = join(__dirname, "..", "..", "..");
const corpus = JSON.parse(
  readFileSync(join(root, "docs", "reviews", "evidence", "eighth-review-remediation-corpus.json"), "utf8"),
) as {
  changed_by_v12: Record<string, guard.ContactKind | null>;
  attack_single: string[];
  legit_single: string[];
  accepted_false_positive_single: string[];
  documented_residual: string[];
  price_lists: string[];
};
const migration = readFileSync(
  join(root, "supabase", "migrations", "20261207190000_contact_guard_v12_bank_prices_and_spellings.sql"),
  "utf8",
);
const v11 = readFileSync(
  join(root, "supabase", "migrations", "20261207120000_contact_guard_v11_windows_and_lookalikes.sql"),
  "utf8",
);
const rollback = readFileSync(
  join(root, "docs", "rollback", "20261207_contact_guard_v12.rollback.sql"),
  "utf8",
);
const sqlText = migration.replace(/'\s*\|\|\s*'/g, "").replace(/''/g, "'");

type Sent = { body: string; created_at: string; by: string };
function oneSender(messages: string[]): { refusedAt: number; kind: string | null } {
  const sent: Sent[] = [];
  let now = Date.parse("2026-12-07T13:30:00Z");
  for (let i = 0; i < messages.length; i++) {
    now += 1000;
    const kind = findContactInfo(messages[i]) ?? findSplitContactInfo(sent, messages[i], now, []);
    if (kind) return { refusedAt: i, kind };
    sent.push({ by: "mb", body: messages[i], created_at: new Date(now).toISOString() });
  }
  return { refusedAt: -1, kind: null };
}

/** A deterministic pseudo-random source, so the generated cases are the same on every run. */
function rng(seed: number) {
  let s = seed;
  return () => (s = (s * 1103515245 + 12345) % 2147483648) / 2147483648;
}

describe("contact guard version 12: eighth-review corpus", () => {
  it("refuses every attack and allows every ordinary message", () => {
    expect({
      missed: corpus.attack_single.filter((t) => findContactInfo(t) === null),
      refused: corpus.legit_single.filter((t) => findContactInfo(t) !== nowExpected(t, null)),
    }).toEqual({ missed: [], refused: [] });
  });

  it("allows all of at least 300 generated realistic price lists", () => {
    expect(corpus.price_lists.length).toBeGreaterThanOrEqual(300);
    expect(corpus.price_lists.filter((t) => findContactInfo(t) !== nowExpected(t, null))).toEqual([]);
    // Every one has three or more prices, most starting 6-9 like a mobile number.
    const sixToNine = corpus.price_lists.filter((t) => /(^|[^0-9])[6-9][0-9]{2,3}([^0-9]|$)/.test(t)).length;
    expect(sixToNine).toBeGreaterThan(250);
  });

  it("keeps the accepted refusals and documented residuals as documented", () => {
    for (const t of corpus.accepted_false_positive_single) expect(findContactInfo(t), t).not.toBeNull();
    for (const t of corpus.documented_residual) expect(findContactInfo(t), t).toBe(nowExpected(t, null));
  });

  it("every decision version 12 changed is listed, and holds", () => {
    for (const [t, k] of Object.entries(CHANGED_BY_V12))
      expect(findContactInfo(t), t).toBe(nowExpected(t, k));
  });

  it("every _V12 example agrees with the module and is in the generated database suite", () => {
    const sql = readFileSync(join(root, "supabase", "tests", "contact_guard_v12.sql"), "utf8");
    for (const [text, kind] of CONTACT_EXAMPLES_V12)
      expect(findContactInfo(text), JSON.stringify(text)).toBe(nowExpected(text, kind));
    expect(sql).toMatch(/ok all \d+ shared examples/);
    for (const [text] of CONTACT_EXAMPLES_V12)
      if (/^[\x20-\x7e]*$/.test(text)) expect(sql, text).toContain(text.replace(/'/g, "''"));
  });
});

describe("contact guard version 12: bank accounts and cash", () => {
  it("refuses requests for and transfers to a bank account (the review's reproduced messages)", () => {
    for (const t of [
      "bank account de do",
      "share bank account",
      "bank account bhejo",
      "apna bank account do",
      "transfer to bank account",
      "send money to bank account",
      "deposit in bank account",
      "pay into bank account",
      "bank account me bhej do",
      "bank account pe transfer kar do",
      "which bank account should I send to?",
      "ur bank account?",
      "drop your bank account",
      "bank account details bhejo",
      "i need cash payment",
      "send it to my bank account",
      "what's your bank account?",
      "I only accept cash",
    ])
      expect(findContactInfo(t), t).toBe("phrase");
    expect(oneSender(["send it to my", "bank account"])).toEqual({ refusedAt: 1, kind: "phrase" });
  });

  it("allows a refund to one's own account, account problems and needing cash", () => {
    for (const t of [
      "refund to my bank account please",
      "the refund came to my bank account",
      "My bank account was debited twice for the app booking, can you check?",
      "Sorry, my bank account got blocked so the payment failed",
      "mera bank account block ho gaya, app se dobara try karunga",
      "I paid from my bank account in the app",
      "We need cash. Any ATM nearby?",
    ])
      expect(findContactInfo(t), t).toBeNull();
  });
});

describe("contact guard version 12: generated adversarial phone numbers", () => {
  const next = rng(81207);
  const mobile = () =>
    String(6 + Math.floor(next() * 4)) + Array.from({ length: 9 }, () => Math.floor(next() * 10)).join("");
  const WORDS = ["then", "and", "also", "plus", "next", "ok", "so", "hmm", "aur", "phir"];
  const word = () => WORDS[Math.floor(next() * WORDS.length)];
  const SPOKEN = ["zero", "one", "two", "three", "four", "five", "six", "seven", "eight", "nine"];
  const doubled = (w: string) => w + w[w.length - 1];

  it("refuses 300 numbers split into words, distant halves, single digits and spelled digits", () => {
    const cases: string[] = [];
    for (let i = 0; i < 60; i++) {
      const m = mobile();
      cases.push(
        `${m.slice(0, 2)} ${word()} ${m.slice(2, 4)} ${word()} ${m.slice(4, 6)} ${word()} ${m.slice(6, 8)} ${word()} ${m.slice(8)}`,
      );
      cases.push(`${m.slice(0, 5)} ${"just some words in between ".repeat(3)}${m.slice(5)}`);
      cases.push(Array.from(m).join(` ${word()} `));
      cases.push(Array.from(m, (d) => doubled(SPOKEN[Number(d)])).join(" "));
      cases.push(Array.from(m, (d) => SPOKEN[Number(d)]).join(""));
    }
    expect(cases).toHaveLength(300);
    expect(cases.filter((t) => findContactInfo(t) !== "phone")).toEqual([]);
  });

  it("refuses distant halves when one half is a round thousand (a price's ending is not a label)", () => {
    const cases = Array.from({ length: 20 }, () => {
      const m = mobile();
      const first = `${m.slice(0, 2)}000`;
      return `${first} ${"just some words in between ".repeat(3)}${m.slice(5)}`;
    });
    expect(cases.filter((t) => findContactInfo(t) !== "phone")).toEqual([]);
    expect(findContactInfo("Packages 65000 or 75000")).toBeNull();
  });

  it("refuses a trailing single digit after the first nine", () => {
    const m = mobile();
    expect(findContactInfo(`call ${m.slice(0, 5)} and also ${m.slice(5, 9)} and ${m[9]}`)).toBe("phone");
  });
});

describe("contact guard version 12: the building blocks", () => {
  it("marks a price list and nothing else", () => {
    expect(maskPriceRuns("options 699, 799, 999 and 1299")).toBe(
      "options 699amt, 799amt, 999amt and 1299amt",
    );
    expect(maskPriceRuns("packages 65000 or 75000")).toBe("packages 65000amt or 75000amt");
    expect(maskPriceRuns("98765 43210")).toBe("98765 43210");
    expect(maskPriceRuns("987 654 3210")).toBe("987 654 3210");
  });

  it("decodes only words made entirely of spoken digits", () => {
    expect(decodeSpokenTokens("nineeight ninee one someone tonight")).toBe("9 8 9 one someone tonight");
  });

  it("every rule version 12 changed or added appears verbatim in the v12 migration", () => {
    for (const name of [
      "FEE_AVOIDANCE_SOURCE",
      "BANK_WEAK_SOURCE",
      "BANK_REQUEST_SOURCE",
      "BANK_BENIGN_SOURCE",
      "BANK_IN_APP_SOURCE",
      "ROUND_AMOUNT_SOURCE",
      "PRICE_LIKE_SOURCE",
      "PRICE_GAP_SOURCE",
      "WINDOW_MOBILE_SOURCE",
      "SINGLE_DIGITS_SOURCE",
    ] as const) {
      const src = (guard as unknown as Record<string, string>)[name];
      expect(typeof src, name).toBe("string");
      expect(sqlText.includes(src), name).toBe(true);
    }
    expect(sqlText).toContain(`(^|[^a-z])(${guard.AMOUNT_LABELS}))[ .:#-]*$`);
    expect(sqlText).toContain(`(${guard.AMOUNT_UNITS})(?![a-z])|/-)`);
    expect(sqlText).toContain(`<= ${guard.PRICE_GAP_CHARS}`);
    expect(sqlText).toContain(`exit when g_e[j] - g_s[i] > ${guard.WINDOW_CHARS};`);
    expect(sqlText).toContain(`<= ${guard.WINDOW_HALVES_CHARS}`);
    expect(sqlText).toContain(`cnt < ${guard.WINDOW_MAX_GROUPS}`);
    expect(sqlText).toContain(`pat text[] := array[${SPOKEN_LOOSE.map(([p]) => `'${p}'`).join(", ")}]`);
    expect(sqlText).toContain(`digit text[] := array[${SPOKEN_LOOSE.map(([, d]) => `'${d}'`).join(", ")}]`);
  });

  it("is re-runnable and its rollback restores version 11 exactly and drops only v12's helpers", () => {
    expect(migration).not.toMatch(/^create function/m);
    expect(rollback.match(/^drop function [^;]+;/gm)).toEqual([
      "drop function private.contact_has_phone_reading(text);",
      "drop function private.contact_decode_spoken(text);",
      "drop function private.contact_split_spoken(text, boolean);",
      "drop function private.contact_mask_price_runs(text);",
    ]);
    const body = (text: string, fn: string) => {
      const start = text.indexOf(`function private.${fn}(`);
      return text.slice(start, text.indexOf("\n$$;", start));
    };
    for (const fn of ["contact_window_phone", "contact_phone_in", "contact_has_phone", "contact_rules"])
      expect(body(rollback, fn), fn).toBe(body(v11, fn));
  });
});
