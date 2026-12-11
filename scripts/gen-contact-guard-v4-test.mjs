// Writes the contact-guard database suites from the shared examples in apps/web/src/contactGuard.ts, so the database
// and the apps are tested on exactly the same examples:
//   supabase/tests/contact_guard_v4.sql  <- CONTACT_EXAMPLES .. _V4 (still true under v5; rehearsed with v4 alone)
//   supabase/tests/contact_guard_v5.sql  <- CONTACT_EXAMPLES .. _V5
//   supabase/tests/contact_guard_v6.sql  <- CONTACT_EXAMPLES .. _V6 (includes the second review's probe corpus)
//   supabase/tests/contact_guard_v7.sql  <- CONTACT_EXAMPLES .. _V7 (the third review's negative remarks)
//   supabase/tests/contact_guard_v8.sql  <- CONTACT_EXAMPLES .. _V8 (the fourth review's probes)
//   supabase/tests/contact_guard_v9.sql  <- CONTACT_EXAMPLES .. _V9 (the fifth review; _V9 also through the trigger)
//   supabase/tests/contact_guard_v10.sql <- CONTACT_EXAMPLES .. _V10 (the sixth review; _V10 also through the trigger)
//   supabase/tests/contact_guard_v11.sql <- CONTACT_EXAMPLES .. _V11 (the seventh review; _V11 also through the trigger)
//   supabase/tests/contact_guard_v12.sql <- CONTACT_EXAMPLES .. _V12 (the eighth review; _V12 also through the trigger)
//   supabase/tests/contact_guard_v13.sql <- CONTACT_EXAMPLES .. _V13 (the v13 redesign; _V13 also through the trigger)
//   supabase/tests/contact_guard_v14.sql <- CONTACT_EXAMPLES .. _V14 (v14: N1-N11 and payments; _V14 also through the trigger)
// node scripts/gen-contact-guard-v4-test.mjs
import { readFileSync, writeFileSync } from "node:fs";

/** SQL literal; invisible characters are written as U& escapes so the file stays readable. */
export function sqlLiteral(s) {
  if (/^[\x20-\x7e]*$/.test(s)) return `'${s.replace(/'/g, "''")}'`;
  const body = [...s]
    .map((ch) => {
      const c = ch.codePointAt(0);
      if (ch === "'") return "''";
      if (ch === "\\") return "\\\\";
      if (c >= 0x20 && c <= 0x7e) return ch;
      // U& escapes: \XXXX for the Basic Multilingual Plane, \+XXXXXX beyond it (emoji).
      return c > 0xffff
        ? `\\+${c.toString(16).padStart(6, "0").toUpperCase()}`
        : `\\${c.toString(16).padStart(4, "0").toUpperCase()}`;
    })
    .join("");
  return `U&'${body}'`;
}

const V4 = ["CONTACT_EXAMPLES", "CONTACT_EXAMPLES_V2", "CONTACT_EXAMPLES_V3", "CONTACT_EXAMPLES_V4"];
const V5 = [...V4, "CONTACT_EXAMPLES_V5"];
const V6 = [...V5, "CONTACT_EXAMPLES_V6"];
const V7 = [...V6, "CONTACT_EXAMPLES_V7"];
const V8 = [...V7, "CONTACT_EXAMPLES_V8"];
const V9 = [...V8, "CONTACT_EXAMPLES_V9"];
const V10 = [...V9, "CONTACT_EXAMPLES_V10"];
const V11 = [...V10, "CONTACT_EXAMPLES_V11"];
const V12 = [...V11, "CONTACT_EXAMPLES_V12"];
const V13 = [...V12, "CONTACT_EXAMPLES_V13"];
const V14 = [...V13, "CONTACT_EXAMPLES_V14"];

export function examples(names = V8) {
  const src = readFileSync("apps/web/src/contactGuard.ts", "utf8");
  const rows = [];
  for (const name of names) {
    const start = src.indexOf(`export const ${name}:`);
    if (start < 0) throw new Error(`${name} not found`);
    const block = src.slice(start, src.indexOf("];", start));
    // Entries may be wrapped over several lines by the formatter; a single-line-only pattern silently dropped them.
    // The formatter writes a string containing " in single quotes ('98765"43210').
    let found = 0;
    for (const m of block.matchAll(
      /\[\s*(?:"((?:[^"\\]|\\.)*)"|'((?:[^'\\]|\\.)*)'),\s*(null|"[a-z]+"),?\s*\]/g,
    )) {
      const text =
        m[1] !== undefined
          ? JSON.parse(`"${m[1]}"`)
          : JSON.parse(`"${m[2].replace(/\\'/g, "'").replace(/"/g, '\\"')}"`);
      rows.push([text, m[3] === "null" ? null : m[3].slice(1, -1)]);
      found++;
    }
    // Every entry starts a line with "[": refuse to write a suite that silently lost one.
    const entries = (block.match(/^\s*\[/gm) ?? []).length;
    if (found !== entries) throw new Error(`${name}: parsed ${found} of ${entries} examples`);
  }
  return rows;
}

/**
 * Examples whose kind changed in a later version while staying refused: [text, kind before, kind from that version,
 * how to tell that version is installed]. The older suites still run after a rollback to the earlier version, so they
 * expect whichever kind the installed version gives.
 */
const V13_INSTALLED = "to_regprocedure('private.contact_run_phone(text)') is not null";
const V14_INSTALLED = "to_regprocedure('private.contact_payment_refused(text)') is not null";
const KIND_CHANGES = [
  // Version 14 reads a count or time inside a number as part of it (finding N1); version 13 ended the run there.
  ["98765 then 4 people then 3210", null, "phone", V14_INSTALLED],
  // After the independent review of v14: a booking summary's other groups must be plausible amounts, so a summary whose
  // digits form a mobile number is read as one ("booking 98765, 4 hours, 3210 coins" cannot be told apart from it).
  ["Booking 78345, 2 hours, 1500 tokens", null, "phone", V14_INSTALLED],
  // After the second independent review of v14: naming an outside way to pay is refused even in an in-app question.
  ["Does the app accept Paytm?", null, "phrase", V14_INSTALLED],
  ["Is there a bank transfer option in the app wallet?", null, "phrase", V14_INSTALLED],
  ["Can I top up tokens by bank transfer in the app?", null, "phrase", V14_INSTALLED],
  // Version 13 reads every run of digit groups whose digits are a phone number; labels and units no longer exempt it.
  ["my number: 98765 (call after 6) and then 43210", "phrase", "phone", V13_INSTALLED],
  ["budget 7000 to 8000 for 25 people", null, "phone", V13_INSTALLED],
  ["Level 98 reached, 76 coins, 543 points, 210 gems", null, "phone", V13_INSTALLED],
  ["House 98, Street 76, sector 54, 3210 sqft", null, "phone", V13_INSTALLED],
  ["seat 98, coach 765, gate 43210", null, "phone", V13_INSTALLED],
  // Version 13 joins "75,000" into one amount; two round amounts are a price list.
  ["75,000 or 90,000 for the full day?", "phone", null, V13_INSTALLED],
  [
    "text me at nine eight seven six five 43210",
    "phrase",
    "phone",
    "to_regprocedure('private.contact_phone_in(text)') is not null",
  ],
  // Version 11 reads the two groups within its window (a phone number); version 10 found the phrase.
  [
    "98765 call me on 43210",
    "phrase",
    "phone",
    "to_regprocedure('private.contact_window_phone(text)') is not null",
  ],
  // Version 12 reads three prices in a row as a price list, not a number; earlier versions refused them.
  ["750 900 1200", "phone", null, "to_regprocedure('private.contact_mask_price_runs(text)') is not null"],
  [
    "I owe 650 + 900 + 1200",
    "phone",
    null,
    "to_regprocedure('private.contact_mask_price_runs(text)') is not null",
  ],
  // Version 11 no longer ends a number at a separator inside a list of amounts; version 10 refused this bill.
  [
    "Bill: 650 + 900 + 1200 = 2750",
    "phone",
    null,
    "to_regprocedure('private.contact_window_phone(text)') is not null",
  ],
];

const kindLiteral = (k) => (k ? `'${k}'` : "null");
function kindSql(t, k) {
  const change = KIND_CHANGES.find(([text]) => text === t);
  // The example lists may hold the kind before the change (the older list) or after it (the newer one).
  if (change && (k === change[2] || k === change[1]))
    return `case when ${change[3]} then ${kindLiteral(change[2])} else ${kindLiteral(change[1])} end`;
  return kindLiteral(k);
}

function write(names, template, out) {
  const rows = examples(names);
  const values = rows.map(([t, k]) => `    (${sqlLiteral(t)}, ${kindSql(t, k)})`).join(",\n");
  const only = examples(names.slice(-1))
    .map(([t, k]) => `    (${sqlLiteral(t)}, ${kindSql(t, k)})`)
    .join(",\n");
  const tpl = readFileSync(template, "utf8");
  writeFileSync(
    out,
    tpl.replace("--EXAMPLES--", values).replace("--COUNT--", String(rows.length)).replace("--V9ONLY--", only),
  );
  console.log(`wrote ${rows.length} examples to ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  write(V4, "supabase/tests/contact_guard_v4.template.sql", "supabase/tests/contact_guard_v4.sql");
  write(V5, "supabase/tests/contact_guard_v5.template.sql", "supabase/tests/contact_guard_v5.sql");
  write(V6, "supabase/tests/contact_guard_v6.template.sql", "supabase/tests/contact_guard_v6.sql");
  write(V7, "supabase/tests/contact_guard_v7.template.sql", "supabase/tests/contact_guard_v7.sql");
  write(V8, "supabase/tests/contact_guard_v8.template.sql", "supabase/tests/contact_guard_v8.sql");
  write(V9, "supabase/tests/contact_guard_v9.template.sql", "supabase/tests/contact_guard_v9.sql");
  write(V10, "supabase/tests/contact_guard_v10.template.sql", "supabase/tests/contact_guard_v10.sql");
  write(V11, "supabase/tests/contact_guard_v11.template.sql", "supabase/tests/contact_guard_v11.sql");
  write(V12, "supabase/tests/contact_guard_v12.template.sql", "supabase/tests/contact_guard_v12.sql");
  write(V13, "supabase/tests/contact_guard_v13.template.sql", "supabase/tests/contact_guard_v13.sql");
  write(V14, "supabase/tests/contact_guard_v14.template.sql", "supabase/tests/contact_guard_v14.sql");
}
