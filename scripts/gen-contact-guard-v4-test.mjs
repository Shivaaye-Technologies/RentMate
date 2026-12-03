// Writes the contact-guard database suites from the shared examples in apps/web/src/contactGuard.ts, so the database
// and the apps are tested on exactly the same examples:
//   supabase/tests/contact_guard_v4.sql  <- CONTACT_EXAMPLES .. _V4 (still true under v5; rehearsed with v4 alone)
//   supabase/tests/contact_guard_v5.sql  <- CONTACT_EXAMPLES .. _V5
//   supabase/tests/contact_guard_v6.sql  <- CONTACT_EXAMPLES .. _V6 (includes the second review's probe corpus)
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
      return c >= 0x20 && c <= 0x7e ? ch : `\\${c.toString(16).padStart(4, "0").toUpperCase()}`;
    })
    .join("");
  return `U&'${body}'`;
}

const V4 = ["CONTACT_EXAMPLES", "CONTACT_EXAMPLES_V2", "CONTACT_EXAMPLES_V3", "CONTACT_EXAMPLES_V4"];
const V5 = [...V4, "CONTACT_EXAMPLES_V5"];
const V6 = [...V5, "CONTACT_EXAMPLES_V6"];

export function examples(names = V6) {
  const src = readFileSync("apps/web/src/contactGuard.ts", "utf8");
  const rows = [];
  for (const name of names) {
    const start = src.indexOf(`export const ${name}:`);
    if (start < 0) throw new Error(`${name} not found`);
    const block = src.slice(start, src.indexOf("];", start));
    for (const m of block.matchAll(/\["((?:[^"\\]|\\.)*)", (null|"[a-z]+")\]/g)) {
      rows.push([JSON.parse(`"${m[1]}"`), m[2] === "null" ? null : m[2].slice(1, -1)]);
    }
  }
  return rows;
}

function write(names, template, out) {
  const rows = examples(names);
  const values = rows.map(([t, k]) => `    (${sqlLiteral(t)}, ${k ? `'${k}'` : "null"})`).join(",\n");
  const tpl = readFileSync(template, "utf8");
  writeFileSync(out, tpl.replace("--EXAMPLES--", values).replace("--COUNT--", String(rows.length)));
  console.log(`wrote ${rows.length} examples to ${out}`);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  write(V4, "supabase/tests/contact_guard_v4.template.sql", "supabase/tests/contact_guard_v4.sql");
  write(V5, "supabase/tests/contact_guard_v5.template.sql", "supabase/tests/contact_guard_v5.sql");
  write(V6, "supabase/tests/contact_guard_v6.template.sql", "supabase/tests/contact_guard_v6.sql");
}
