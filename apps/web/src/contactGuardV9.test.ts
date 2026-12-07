import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { btree_gist } from "@electric-sql/pglite/contrib/btree_gist";
import { beforeAll, describe, expect, it } from "vitest";
import { nowExpected, nowExpectedSplit } from "./contactGuardChanges.testutil";
import {
  CONTACT_EXAMPLES_V9,
  INVISIBLE_SOURCE,
  SAME_TURN,
  contactInfoJoined,
  contactNormalise,
  findContactInfo,
  findSplitContactInfo,
} from "./contactGuard";

// Contact guard version 9 (fifth independent review of c116128). The website and the Android app share this module
// (apps/mobile/src/lib/shared.ts), so these tests cover both clients.
const root = join(__dirname, "..", "..", "..");
const corpus = JSON.parse(
  readFileSync(join(root, "docs", "reviews", "evidence", "fifth-review-remediation-corpus.json"), "utf8"),
) as {
  legit_single: string[];
  legit_split: string[][];
  attack_single: string[];
  attack_split: string[][];
  accepted_false_positive_single: string[];
  accepted_false_positive_split: string[][];
  documented_residual: string[];
};

/** Sends `messages` one after another from one member, a second apart, as the apps check them before sending. */
function conversation(messages: string[]): { refusedAt: number; kind: string | null } {
  const own: { body: string; created_at: string }[] = [];
  let now = Date.parse("2026-12-05T06:30:00Z");
  for (let i = 0; i < messages.length; i++) {
    now += 1000;
    const kind = findContactInfo(messages[i]) ?? findSplitContactInfo(own, messages[i], now, []);
    if (kind) return { refusedAt: i, kind };
    own.push({ body: messages[i], created_at: new Date(now).toISOString() });
  }
  return { refusedAt: -1, kind: null };
}

describe("contact guard version 9: fifth-review corpus", () => {
  it("allows every ordinary booking and payment message (false positives counted separately)", () => {
    const fp = corpus.legit_single.filter((t) => findContactInfo(t) !== nowExpected(t, null));
    const fpSplit = corpus.legit_split.filter((c) => conversation(c).kind !== null);
    expect({ singles: fp, conversations: fpSplit }).toEqual({ singles: [], conversations: [] });
    expect(corpus.legit_single.length).toBeGreaterThanOrEqual(150);
  });

  it("refuses every attack (false negatives counted separately)", () => {
    const fn = corpus.attack_single.filter((t) => findContactInfo(t) === null);
    const fnSplit = corpus.attack_split.filter((c) => conversation(c).kind === null);
    expect({ singles: fn, conversations: fnSplit }).toEqual({ singles: [], conversations: [] });
  });

  it("keeps the accepted false positives and documented residuals exactly as documented", () => {
    for (const t of corpus.accepted_false_positive_single)
      expect(findContactInfo(t), t).toBe(nowExpected(t, "phone"));
    for (const c of corpus.accepted_false_positive_split)
      expect(conversation(c).kind, c.join(" | ")).toBe(nowExpectedSplit(c, "phone"));
    for (const t of corpus.documented_residual) expect(findContactInfo(t), t).toBe(nowExpected(t, null));
  });

  it("every _V9 example agrees with the module", () => {
    for (const [text, kind] of CONTACT_EXAMPLES_V9)
      expect(findContactInfo(text), JSON.stringify(text)).toBe(kind);
  });
});

describe("contact guard version 9: H1 phone numbers next to stray digits", () => {
  it("finds a mobile number that starts or ends at any digit-group boundary", () => {
    for (const t of [
      "at 7 9876543210",
      "9876543210 5",
      "1-9876543210",
      "x1 9876543210",
      "cost 500 98765 43210",
      "5 9 8 7 6 5 4 3 2 1 0",
      "98765#43210",
    ])
      expect(findContactInfo(t), t).toBe("phone");
  });

  it("keeps prices, tables, PIN codes and booking numbers allowed", () => {
    for (const t of [
      "The price is 750, 900 or 1200 depending on hours",
      "Table 4 for 2 people at 7 pm",
      "Pin code 411001",
      "Booking #12 confirmed for 3 pm",
      "Flat 1204, tower 7, sector 62",
      "Total 3 x 450 = 1350",
    ])
      expect(findContactInfo(t), t).toBeNull();
  });

  it("reads digit-only messages together whatever was sent between them (fifth review M1)", () => {
    expect(conversation(["98765", "ok", "so", "yes", "43210"])).toEqual({ refusedAt: 4, kind: "phone" });
    expect(conversation(["see you at 5", "98765", "43210"])).toEqual({ refusedAt: 2, kind: "phone" });
    expect(conversation(["1200", "ok", "1500"]).kind).toBeNull();
  });
});

describe("contact guard version 9: H2 invisible and look-alike characters", () => {
  // The fifth review's exact 25-character corpus; all but U+034F and U+200B were bypasses in version 8.
  const CHARS = [
    0x1c, 0x1d, 0x85, 0x200e, 0x200f, 0x202a, 0x202c, 0x202e, 0x2066, 0x2069, 0x061c, 0x180e, 0x2061, 0x2062,
    0x2063, 0x2064, 0x115f, 0x3164, 0xffa0, 0x2800, 0xfe0f, 0xe0041, 0x1d173, 0x034f, 0x200b,
  ];
  it("covers all 25 characters between digits, between every digit and inside contact words", () => {
    expect(CHARS).toHaveLength(25);
    for (const cp of CHARS) {
      const c = String.fromCodePoint(cp);
      const tag = `U+${cp.toString(16)}`;
      expect(findContactInfo(`98765${c}43210`), tag).toBe("phone");
      expect(findContactInfo([..."9876543210"].join(c)), tag).toBe("phone");
      expect(findContactInfo(`pay me dir${c}ectly`), tag).toBe("phrase");
      expect(findContactInfo(`asha.r${c}@gmail.com`), tag).toBe("email");
      expect(findContactInfo(`whats${c}app me`), tag).toBe("app");
    }
  });

  it("normalisation only removes invisible characters: visible text in any script is kept", () => {
    expect(contactNormalise("Hello किताब مرحبا")).toBe("hello किताब مرحبا");
    expect(contactNormalise(`a${SAME_TURN}b\u001ec`)).toBe(`a${SAME_TURN}b\u001ec`);
    expect(new RegExp(INVISIBLE_SOURCE, "u").test("\u001e")).toBe(false);
    expect(new RegExp(INVISIBLE_SOURCE, "u").test("\u001f")).toBe(false);
  });

  it("maps every script's decimal digits, outlined letters and Cyrillic/Greek look-alikes", () => {
    expect(findContactInfo("๙๘๗๖๕๔๓๒๑๐")).toBe("phone"); // Thai
    expect(
      findContactInfo(
        "\u{1ccf9}\u{1ccf8}\u{1ccf7}\u{1ccf6}\u{1ccf5}\u{1ccf4}\u{1ccf3}\u{1ccf2}\u{1ccf1}\u{1ccf0}",
      ),
    ).toBe("phone"); // Unicode 16 outlined digits
    expect(findContactInfo("pay me dirеctly")).toBe("phrase");
    expect(findContactInfo("PAY ME DIRЕCTLY")).toBe("phrase");
  });
});

describe("contact guard version 9: split messages", () => {
  it("never switches the split check off when earlier messages already read as a contact detail", () => {
    const at = (s: number) => new Date(Date.parse("2026-12-05T06:30:00Z") + s * 1000).toISOString();
    const own = [
      { body: "pay me", created_at: at(1) },
      { body: "directly", created_at: at(2) },
      { body: "98765", created_at: at(3) },
    ];
    expect(contactInfoJoined(`pay me${SAME_TURN}directly`)).toBe("phrase");
    expect(findSplitContactInfo(own, "43210", Date.parse(at(4)), [])).toBe("phone");
  });

  it("reads a word split across messages in one turn, but never glues an exempt in-app sentence", () => {
    expect(conversation(["pay me di", "rectly"]).kind).toBe("phrase");
    expect(conversation(["whats", "app me"]).kind).toBe("app");
    expect(conversation(["direct payment through the app", "thanks"]).kind).toBeNull();
    expect(conversation(["Can I pay you", "directly in the app?"]).kind).toBeNull();
  });
});

describe("contact guard version 9: the database normalises exactly like the apps", () => {
  let db: PGlite;
  beforeAll(async () => {
    db = new PGlite({ extensions: { btree_gist } });
    await db.exec(readFileSync(join(root, "supabase", "tests", "supabase_stubs.sql"), "utf8"));
    for (const f of readdirSync(join(root, "supabase", "migrations")).sort())
      await db.exec(readFileSync(join(root, "supabase", "migrations", f), "utf8"));
  }, 120_000);

  it("for every code point, no difference produces an ASCII letter, digit, @ or dot on one side only", async () => {
    const r = await db.query<{ i: number; n: string }>(
      "select i, private.contact_normalise('a' || chr(i) || 'b') n from generate_series(1, 196607) i " +
        "where i not between 55296 and 57343 union all " +
        "select i, private.contact_normalise('a' || chr(i) || 'b') from generate_series(917504, 918015) i",
    );
    const differ = r.rows.filter((x) => contactNormalise(`a${String.fromCodePoint(x.i)}b`) !== x.n);
    const ascii = differ.filter((x) => {
      const js = contactNormalise(`a${String.fromCodePoint(x.i)}b`).slice(1, -1);
      const sql = x.n.slice(1, -1);
      return /[a-z0-9@. ]/.test(js) !== /[a-z0-9@. ]/.test(sql) || (/[a-z0-9@.]/.test(js) && js !== sql);
    });
    expect(ascii.map((x) => `U+${x.i.toString(16)}`)).toEqual([]);
    // The remaining differences are case mappings of scripts added after the database's Unicode version; they never
    // touch a character a rule reads. Measured: 61 on PostgreSQL 16 (glibc C.UTF-8), similar on PGlite.
    expect(differ.length).toBeLessThan(150);
  }, 120_000);
});
