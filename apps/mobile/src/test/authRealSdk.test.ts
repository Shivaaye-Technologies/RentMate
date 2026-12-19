// Seventh review: the auth flows against the REAL installed supabase-js (2.119.x, the same createClient options the
// app uses in src/lib/supabase.ts), with an in-process fake Supabase Auth server. The fake server checks PKCE as Supabase
// does: a code exchange succeeds only with the verifier whose S256 challenge was sent when that flow started. No network
// is used. This proves the app's code and the SDK together; it does not prove the hosted project's redirect allow-list
// (that needs Supabase settings, docs/AUTH_REDIRECT_SETTINGS.md, and a device).
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { createClient } from "@supabase/supabase-js";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  GOOGLE_CANCELLED,
  GOOGLE_TIMED_OUT,
  LINK_INCOMPLETE,
  completeEmailLink,
  continueWithGoogle,
  endRecoverySession,
  requestPasswordReset,
  resetCodeExchanges,
  signInWithGoogle,
  type AuthClient,
} from "../lib/auth";
import { SUPABASE_AUTH_OPTIONS } from "../lib/supabaseOptions";

vi.mock("../lib/diagnostics", () => ({ record: () => undefined }));

const URL_ = "https://abcdefghijklmnopqrst.supabase.co";
const CALLBACK = "rentmate://auth/callback";
const RESET = "rentmate://auth/reset";
const b64url = (buf: Buffer) =>
  buf.toString("base64").replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");

/** A fake Supabase Auth server: issues codes for started flows and checks PKCE on exchange. */
function fakeServer() {
  const challenges = new Map<string, string>(); // auth code -> code_challenge
  const started: { kind: "recover" | "authorize"; challenge: string; redirectTo: string | null }[] = [];
  let logoutStatus = 204;
  let codes = 0;
  const session = (id: string) => ({
    access_token: `at-${id}`,
    refresh_token: `rt-${id}`,
    expires_in: 3600,
    expires_at: Math.floor(Date.now() / 1000) + 3600,
    token_type: "bearer",
    user: {
      id: "00000000-0000-4000-8000-000000000001",
      aud: "authenticated",
      role: "authenticated",
      email: "m@x.test",
    },
  });
  const json = (status: number, body: unknown) =>
    new Response(status === 204 ? null : JSON.stringify(body), {
      status,
      headers: { "content-type": "application/json" },
    });
  const fetchImpl = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url);
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    if (url.pathname === "/auth/v1/recover") {
      started.push({
        kind: "recover",
        challenge: body.code_challenge,
        redirectTo: url.searchParams.get("redirect_to"),
      });
      return json(200, {});
    }
    if (url.pathname === "/auth/v1/token" && url.searchParams.get("grant_type") === "pkce") {
      const expected = challenges.get(body.auth_code);
      if (!expected)
        return json(404, {
          code: "flow_state_not_found",
          msg: "invalid flow state, no valid flow state found",
        });
      if (
        b64url(
          createHash("sha256")
            .update(body.code_verifier ?? "")
            .digest(),
        ) !== expected
      )
        return json(400, {
          code: "bad_code_verifier",
          msg: "code challenge does not match previously saved code verifier",
        });
      challenges.delete(body.auth_code);
      return json(200, session(body.auth_code));
    }
    if (url.pathname === "/auth/v1/logout")
      return json(logoutStatus, { code: "unexpected_failure", msg: "boom" });
    if (url.pathname === "/auth/v1/user") return json(200, session("u").user);
    return json(404, { msg: `unexpected ${url.pathname}` });
  };
  return {
    fetchImpl,
    started,
    /** The app link the server would redirect to for a started flow: a fresh code bound to that flow's challenge. */
    linkFor(flow: { challenge: string; redirectTo: string | null }) {
      const code = `code-${++codes}`;
      challenges.set(code, flow.challenge);
      const r = new URL(flow.redirectTo ?? "");
      r.searchParams.set("code", code);
      return r.toString().replace(/^rentmate:\/\/\/?/, "rentmate://");
    },
    authorizeFlow(authorizeUrl: string) {
      const u = new URL(authorizeUrl);
      return {
        challenge: u.searchParams.get("code_challenge") ?? "",
        redirectTo: u.searchParams.get("redirect_to"),
      };
    },
    setLogoutStatus(s: number) {
      logoutStatus = s;
    },
  };
}

/**
 * The app's own auth settings (SUPABASE_AUTH_OPTIONS, imported, not copied) with memory storage and the fake server.
 * `override` changes one setting for the test that shows what the flow-id setting fixes; nothing else is replaced.
 */
function realClient(
  server: ReturnType<typeof fakeServer>,
  override: Partial<Record<keyof typeof SUPABASE_AUTH_OPTIONS, unknown>> = {},
) {
  const mem = new Map<string, string>();
  const storage = {
    getItem: async (k: string) => mem.get(k) ?? null,
    setItem: async (k: string, v: string) => void mem.set(k, v),
    removeItem: async (k: string) => void mem.delete(k),
  };
  const client = createClient(URL_, "sb_publishable_test", {
    auth: { ...SUPABASE_AUTH_OPTIONS, storage, ...override } as typeof SUPABASE_AUTH_OPTIONS & {
      storage: typeof storage;
    },
    global: { fetch: server.fetchImpl as typeof fetch },
  });
  clients.push(client);
  return client as unknown as AuthClient;
}
const clients: { auth: { stopAutoRefresh(): Promise<void> } }[] = [];
afterEach(async () => {
  for (const c of clients.splice(0)) await c.auth.stopAutoRefresh();
});

const signedIn = async (c: AuthClient) => Boolean((await c.auth.getSession()).data.session);

beforeEach(() => resetCodeExchanges());

describe("the app's Supabase client settings", () => {
  it("supabase.ts builds its client from SUPABASE_AUTH_OPTIONS, which turns the flow id on", () => {
    const src = readFileSync(join(__dirname, "..", "lib", "supabase.ts"), "utf8");
    expect(src).toContain("auth: { ...SUPABASE_AUTH_OPTIONS, storage }");
    expect(SUPABASE_AUTH_OPTIONS.experimental.appendPkceFlowIdToRedirects).toBe(true);
    expect(SUPABASE_AUTH_OPTIONS.flowType).toBe("pkce");
  });
});

describe("PKCE flow ids with the real SDK (seventh review M: reset link after a Google attempt)", () => {
  it("the app's client sends sb_flow_id on the reset redirect, and the reset link still works after Google was started", async () => {
    const server = fakeServer();
    const client = realClient(server);
    expect(await requestPasswordReset(client, "m@x.test", RESET)).toEqual({ ok: true });
    const reset = server.started[0];
    expect(reset.redirectTo).toMatch(/^rentmate:\/\/auth\/reset\?sb_flow_id=[A-Za-z0-9_-]{8,64}$/);
    // The member then taps "Continue with Google" and closes it: a second PKCE flow is stored.
    const google = await signInWithGoogle(client, CALLBACK, URL_);
    expect(google.ok).toBe(true);
    // The reset link from the email finishes with the reset flow's own verifier.
    expect(await completeEmailLink(client, server.linkFor(reset))).toEqual({ ok: true });
    expect(await signedIn(client)).toBe(true);
  });

  it("without appendPkceFlowIdToRedirects (the reviewed build) the same sequence fails: what the setting fixes", async () => {
    const server = fakeServer();
    const client = realClient(server, { experimental: { appendPkceFlowIdToRedirects: false } });
    await requestPasswordReset(client, "m@x.test", RESET);
    const reset = server.started[0];
    expect(reset.redirectTo).toBe(RESET);
    await signInWithGoogle(client, CALLBACK, URL_);
    const r = await completeEmailLink(client, server.linkFor(reset));
    expect(r.ok).toBe(false);
    expect(await signedIn(client)).toBe(false);
  });

  it("Google sign-in completes with its own flow, also after a reset email was requested meanwhile", async () => {
    const server = fakeServer();
    const client = realClient(server);
    let authorizeUrl = "";
    const result = continueWithGoogle(
      client,
      async (url) => {
        authorizeUrl = url;
        await requestPasswordReset(client, "m@x.test", RESET); // another flow starts while the browser is open
        return { type: "success", url: server.linkFor(server.authorizeFlow(url)) };
      },
      CALLBACK,
      { authOrigin: URL_ },
    );
    expect(await result).toEqual({ ok: true });
    expect(new URL(authorizeUrl).searchParams.get("redirect_to")).toMatch(
      /^rentmate:\/\/auth\/callback\?sb_flow_id=/,
    );
    expect(await signedIn(client)).toBe(true);
  });
});

describe("password reset sign-out with the real SDK (seventh review M)", () => {
  it("a failing /logout still leaves the phone signed out, and the screen is told so", async () => {
    const server = fakeServer();
    const client = realClient(server);
    await requestPasswordReset(client, "m@x.test", RESET);
    expect(await completeEmailLink(client, server.linkFor(server.started[0]))).toEqual({ ok: true });
    expect(await signedIn(client)).toBe(true);
    server.setLogoutStatus(500);
    const { error } = await client.auth.signOut({ scope: "local" }).then((r) => r);
    expect(error).toBeTruthy(); // the SDK reports the failed server call ...
    expect(await signedIn(client)).toBe(false); // ... after removing the local session
  });

  it("endRecoverySession answers from the session, not from the error", async () => {
    const server = fakeServer();
    const client = realClient(server);
    await requestPasswordReset(client, "m@x.test", RESET);
    await completeEmailLink(client, server.linkFor(server.started[0]));
    server.setLogoutStatus(500);
    expect(await endRecoverySession(client)).toBe(true);
    expect(await signedIn(client)).toBe(false);
  });
});

describe("Google browser session edge cases with the real SDK (seventh review L)", () => {
  it("a dismiss that beats the app link is not reported as cancelled when the link signs the member in", async () => {
    const server = fakeServer();
    const client = realClient(server);
    const r = await continueWithGoogle(
      client,
      async (url) => {
        // Android: the app becomes active ("dismiss") just before the auth/callback route exchanges the link.
        const link = server.linkFor(server.authorizeFlow(url));
        setTimeout(() => void completeEmailLink(client, link), 50);
        return { type: "dismiss" };
      },
      CALLBACK,
      { authOrigin: URL_, settleMs: 1000 },
    );
    expect(r).toEqual({ ok: true });
    expect(await signedIn(client)).toBe(true);
  });

  it("a real dismiss is still reported as cancelled", async () => {
    const server = fakeServer();
    const client = realClient(server);
    const r = await continueWithGoogle(client, async () => ({ type: "dismiss" }), CALLBACK, {
      authOrigin: URL_,
      settleMs: 250,
    });
    expect(r).toEqual({ ok: false, cancelled: true, message: GOOGLE_CANCELLED });
  });

  it("a browser session that never reports back times out and the next attempt can start", async () => {
    const server = fakeServer();
    const client = realClient(server);
    const cancel = vi.fn();
    const stuck = await continueWithGoogle(client, () => new Promise(() => undefined), CALLBACK, {
      authOrigin: URL_,
      timeoutMs: 50,
      cancel,
    });
    expect(stuck).toEqual({ ok: false, message: GOOGLE_TIMED_OUT });
    expect(cancel).toHaveBeenCalledTimes(1);
    const next = await continueWithGoogle(
      client,
      async (url) => ({ type: "success", url: server.linkFor(server.authorizeFlow(url)) }),
      CALLBACK,
      { authOrigin: URL_ },
    );
    expect(next).toEqual({ ok: true });
  });

  it("refuses an authorization URL that is not on the configured Supabase project", async () => {
    const server = fakeServer();
    const client = realClient(server);
    const open = vi.fn();
    const r = await continueWithGoogle(client, open, CALLBACK, {
      authOrigin: "https://otherprojectref0000.supabase.co",
    });
    expect(r.ok).toBe(false);
    expect(open).not.toHaveBeenCalled();
    expect((await signInWithGoogle(client, CALLBACK, URL_)).ok).toBe(true);
  });

  it("an already-used link opened again after signing out says so instead of a false success", async () => {
    const server = fakeServer();
    const client = realClient(server);
    await requestPasswordReset(client, "m@x.test", RESET);
    const link = server.linkFor(server.started[0]);
    expect(await completeEmailLink(client, link)).toEqual({ ok: true });
    expect(await completeEmailLink(client, link)).toEqual({ ok: true }); // still signed in: same result, no new exchange
    await client.auth.signOut({ scope: "local" });
    expect(await completeEmailLink(client, link)).toEqual({ ok: false, message: LINK_INCOMPLETE });
  });
});
