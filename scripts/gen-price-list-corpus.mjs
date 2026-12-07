// Generates the eighth review's price-list corpus: realistic menu, package and bill messages with three to five prices,
// deliberately biased to prices starting 6-9 (the digits a mobile number starts with) and to the usual endings
// (…0, …49, …99, …25, …75, …95). Deterministic (fixed seed), written into
// docs/reviews/evidence/eighth-review-remediation-corpus.json under "price_lists". Every one must be allowed by the
// app (apps/web/src/contactGuardV12.test.ts) and by the database (supabase/tests/contact_guard_v12.sql).
//   node scripts/gen-price-list-corpus.mjs
import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

let seed = 20261207;
const rnd = () => {
  seed = (seed * 1103515245 + 12345) % 2147483648;
  return seed / 2147483648;
};
const pick = (a) => a[Math.floor(rnd() * a.length)];
const ENDINGS = ["0", "49", "99", "50", "00", "25", "75", "95", "90", "80", "60", "40", "20"];
function price(minLen = 3, maxLen = 4) {
  const len = minLen + Math.floor(rnd() * (maxLen - minLen + 1));
  const end = pick(ENDINGS);
  const lead = rnd() < 0.7 ? pick(["6", "7", "8", "9"]) : pick(["1", "2", "3", "4", "5"]);
  let mid = "";
  while (lead.length + mid.length + end.length < len) mid += String(Math.floor(rnd() * 10));
  return (lead + mid + end).slice(0, Math.max(len, lead.length + end.length));
}
const TEMPLATES = [
  (p) => `Options: ${p[0]}, ${p[1]}, ${p[2]} and ${p[3]}`,
  (p) => `${p[0]} / ${p[1]} / ${p[2]}`,
  (p) => `Rs ${p[0]}, Rs ${p[1]} or Rs ${p[2]}`,
  (p) => `₹${p[0]} - ₹${p[1]} - ₹${p[2]}`,
  (p) => `Basic ${p[0]}, standard ${p[1]}, premium ${p[2]}`,
  (p) => `${p[0]} for 1 hour, ${p[1]} for 2 hours, ${p[2]} for 3 hours`,
  (p) => `Menu: coffee ${p[0]}, sandwich ${p[1]}, cake ${p[2]}`,
  (p) => `prices are ${p[0]} ${p[1]} ${p[2]} ${p[3]}`,
  (p) => `${p[0]}/- ${p[1]}/- ${p[2]}/-`,
  (p) => `I owe ${p[0]} + ${p[1]} + ${p[2]}`,
  (p) => `Total ${p[0]} + ${p[1]} + ${p[2]} = ${Number(p[0]) + Number(p[1]) + Number(p[2])}`,
  (p) => `${p[0]} ka coffee, ${p[1]} ka sandwich aur ${p[2]} ka cake`,
  (p) => `packages ${p[0]}, ${p[1]} aur ${p[2]} rupaye`,
  (p) => `${p[0]} ya ${p[1]} ya ${p[2]}, jo bhi theek lage`,
  (p) => `first ${p[0]}, then ${p[1]}, then ${p[2]}`,
  (p) => `The cafe has combos at ${p[0]}, ${p[1]}, ${p[2]} and ${p[3]} rupees`,
  (p) => `Silver ${p[0]} | Gold ${p[1]} | Platinum ${p[2]}`,
  (p) => `Coffee ${p[0]}, tea ${p[1]}, juice ${p[2]}, snacks ${p[3]}, dessert ${p[4]}`,
  (p) => `Rates: ${p[0]}, ${p[1]}, ${p[2]} (all inclusive)`,
  (p) => `Brunch ${p[0]} or dinner ${p[1]}, drinks ${p[2]} extra`,
];
const out = new Set();
while (out.size < 320) {
  const t = pick(TEMPLATES);
  out.add(t([price(), price(), price(3, 4), price(), price()]));
}
const path = "docs/reviews/evidence/eighth-review-remediation-corpus.json";
const corpus = JSON.parse(readFileSync(path, "utf8"));
corpus.price_lists = [...out];
writeFileSync(path, `${JSON.stringify(corpus, null, 2)}\n`);
execFileSync("npx", ["prettier", "--write", path], { stdio: "ignore" });
console.log(`wrote ${out.size} price lists to ${path}`);
