#!/usr/bin/env node
// Read-only staging smoke check (Round 5.2). Signs in with EXISTING adult test accounts and checks that the staging
// API trusts the same Supabase project as the APK, and what each core table/function returns under RLS.
// It never writes, never prints tokens, emails, passwords or profile data: only HTTP status codes and row counts.
//
// Credentials: a file OUTSIDE the repo (default ~/.rentmate-staging-accounts, chmod 600) with lines
//   A_EMAIL=...   A_PASSWORD=...   B_EMAIL=...   B_PASSWORD=...     (B is optional)
// URLs and the public anon key: env EXPO_PUBLIC_SUPABASE_URL / EXPO_PUBLIC_SUPABASE_ANON_KEY / EXPO_PUBLIC_API_URL,
// or read from the GitHub repository variables the APK build uses (`gh variable get`).
import { execFileSync } from "node:child_process";
import { readFileSync, statSync } from "node:fs";
import { homedir } from "node:os";

const fromGh = (name) => {
  try {
    return execFileSync("gh", ["variable", "get", name], { encoding: "utf8" }).trim();
  } catch {
    return "";
  }
};
const SUPABASE = process.env.EXPO_PUBLIC_SUPABASE_URL || fromGh("EXPO_PUBLIC_SUPABASE_URL");
const ANON = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || fromGh("EXPO_PUBLIC_SUPABASE_ANON_KEY");
const API = process.env.EXPO_PUBLIC_API_URL || fromGh("EXPO_PUBLIC_API_URL");
if (!SUPABASE || !ANON || !API) {
  console.error("Missing Supabase URL, anon key or API URL (env or gh variables).");
  process.exit(2);
}

const credFile = process.env.RENTMATE_STAGING_ACCOUNTS || `${homedir()}/.rentmate-staging-accounts`;
let creds;
try {
  if ((statSync(credFile).mode & 0o077) !== 0) {
    console.error(`${credFile} is readable by others: run chmod 600 on it first.`);
    process.exit(2);
  }
  creds = Object.fromEntries(
    readFileSync(credFile, "utf8")
      .split(/\r?\n/)
      .map((l) => l.match(/^\s*([A-Z_]+)\s*=\s*(.*?)\s*$/))
      .filter(Boolean)
      .map((m) => [m[1], m[2]]),
  );
} catch {
  console.error(
    `Create ${credFile} (chmod 600) with A_EMAIL/A_PASSWORD (and optionally B_EMAIL/B_PASSWORD).`,
  );
  process.exit(2);
}

console.log(`Supabase project: ${new URL(SUPABASE).hostname.split(".")[0]}`);
console.log(`API: ${new URL(API).host}`);

async function call(url, init = {}) {
  try {
    const res = await fetch(url, { ...init, signal: AbortSignal.timeout(90_000) });
    const text = await res.text();
    let body = null;
    try {
      body = JSON.parse(text);
    } catch {
      /* not JSON */
    }
    return { status: res.status, body };
  } catch (e) {
    return { status: 0, body: { error: String(e?.name ?? e) } };
  }
}
const count = (b) => (Array.isArray(b) ? b.length : b && typeof b === "object" ? "object" : "-");
// Only short, non-personal error codes/messages are shown (never row contents).
const why = (b) => {
  if (!b || Array.isArray(b)) return "";
  const s = [b.code, b.error, b.message].filter((x) => typeof x === "string").join(" ");
  return s ? ` (${s.slice(0, 120)})` : "";
};

let failures = 0;
const check = (label, r, ok) => {
  const pass = ok(r);
  if (!pass) failures++;
  console.log(
    `  ${pass ? "PASS" : "FAIL"}  ${label}: HTTP ${r.status}, rows ${count(r.body)}${pass ? "" : why(r.body)}`,
  );
};

async function account(tag) {
  const email = creds[`${tag}_EMAIL`];
  const password = creds[`${tag}_PASSWORD`];
  if (!email || !password) return;
  console.log(`\nAccount ${tag}`);
  const auth = await call(`${SUPABASE}/auth/v1/token?grant_type=password`, {
    method: "POST",
    headers: { apikey: ANON, "content-type": "application/json" },
    body: JSON.stringify({ email, password }),
  });
  check("sign in to the APK's Supabase project", auth, (r) => r.status === 200 && !!r.body?.access_token);
  const token = auth.body?.access_token;
  if (!token) return;
  const user = { apikey: ANON, authorization: `Bearer ${token}` };
  const rest = (path, init = {}) =>
    call(`${SUPABASE}/rest/v1/${path}`, { ...init, headers: { ...user, ...init.headers } });
  const rpc = (fn, args = {}) =>
    rest(`rpc/${fn}`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify(args),
    });
  const api = (path) => call(`${API}${path}`, { headers: { authorization: `Bearer ${token}` } });

  // Same project: the API verifies this project's token (401 would mean a different project or a bad JWKS/secret).
  check(
    "API accepts this project's token (GET /api/v1/matches = Home feed)",
    await api("/api/v1/matches"),
    (r) => [200, 404].includes(r.status),
  );
  check("own profile (rpc get_my_profile)", await rpc("get_my_profile"), (r) => r.status === 200);
  check("discover_profiles rpc", await rpc("discover_profiles", { p_limit: 20 }), (r) => r.status === 200);
  check(
    "subscription entitlement (rpc my_subscription_entitlement)",
    await rpc("my_subscription_entitlement"),
    (r) => r.status === 200,
  );
  for (const [table, cols] of [
    ["likes", "liker_id"],
    ["matches", "id"],
    ["messages", "id"],
    ["passes", "passer_id"],
    ["bookings", "id"],
    ["booking_messages", "id"],
    ["token_ledger", "id"],
  ])
    check(`read own ${table} (RLS)`, await rest(`${table}?select=${cols}&limit=5`), (r) => r.status === 200);
  check(
    "Nearby preview (GET /api/v1/people/nearby, needs the Round 5.1 API deployed)",
    await api("/api/v1/people/nearby?ring=all"),
    (r) => r.status === 200,
  );
}

await account("A");
await account("B");
console.log(
  `\n${failures === 0 ? "All checks passed." : `${failures} check(s) failed.`} Nothing was written.`,
);
process.exit(failures === 0 ? 0 : 1);
