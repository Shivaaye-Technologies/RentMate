// Writes supabase/tests/contact_guard_v4.sql from CONTACT_EXAMPLES..._V5 in apps/web/src/contactGuard.ts, so the
// database and the apps are tested on exactly the same examples.  node scripts/gen-contact-guard-v4-test.mjs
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

export function examples() {
  const src = readFileSync("apps/web/src/contactGuard.ts", "utf8");
  const rows = [];
  for (const name of [
    "CONTACT_EXAMPLES",
    "CONTACT_EXAMPLES_V2",
    "CONTACT_EXAMPLES_V3",
    "CONTACT_EXAMPLES_V4",
    "CONTACT_EXAMPLES_V5",
  ]) {
    const start = src.indexOf(`export const ${name}:`);
    const block = src.slice(start, src.indexOf("];", start));
    for (const m of block.matchAll(/\["((?:[^"\\]|\\.)*)", (null|"[a-z]+")\]/g)) {
      rows.push([JSON.parse(`"${m[1]}"`), m[2] === "null" ? null : m[2].slice(1, -1)]);
    }
  }
  return rows;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const rows = examples();
  const values = rows.map(([t, k]) => `    (${sqlLiteral(t)}, ${k ? `'${k}'` : "null"})`).join(",\n");
  const tpl = readFileSync("supabase/tests/contact_guard_v4.template.sql", "utf8");
  writeFileSync(
    "supabase/tests/contact_guard_v4.sql",
    tpl.replace("--EXAMPLES--", values).replace("--COUNT--", String(rows.length)),
  );
  console.log(`wrote ${rows.length} examples`);
}
