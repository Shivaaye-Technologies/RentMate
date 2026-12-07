// Android authentication repair: password visibility, Google sign-in and sign-up through an in-app browser session,
// one-time PKCE code exchange, password recovery and safe error messages. Supabase and the browser are test doubles;
// these tests do not prove that real Google sign-in works (that needs a device and the Supabase Google provider).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";
import {
  ADULT_REQUIRED,
  ADULT_REQUIRED_GOOGLE,
  AUTH_CALLBACK_PATH,
  AUTH_RESET_PATH,
  GOOGLE_BROWSER_FAILED,
  GOOGLE_CANCELLED,
  GOOGLE_IN_PROGRESS,
  LINK_INCOMPLETE,
  callbackForRoute,
  callbackParams,
  completeEmailLink,
  completeOAuthLink,
  continueWithGoogle,
  endRecoverySession,
  errorReference,
  validFlowId,
  authProjectOf,
  continueWithGoogleSignUp,
  exchangeCodeOnce,
  parseAuthCallback,
  requestPasswordReset,
  resetCodeExchanges,
  setNewPassword,
  signIn,
  signUp,
  type AuthClient,
  type OpenAuthSession,
} from "../lib/auth";
import { clearDiagnostics, diagnosticsText } from "../lib/diagnostics";
import { passwordToggle } from "../lib/passwordToggle";
import { classifyAuthError } from "../lib/shared";

const root = join(__dirname, "..", "..");
const src = (p: string) => readFileSync(join(root, p), "utf8");
const AUTHORIZE = "https://example.supabase.co/auth/v1/authorize?provider=google";
const CALLBACK = "rentmate://auth/callback";

/**
 * A Supabase auth double with a session like the SDK's: a successful code exchange signs the phone in, signOut signs it
 * out, getSession reports it. `signedIn` starts with a session (a recovery link already exchanged).
 */
function fakeAuth(over: Partial<AuthClient["auth"]> = {}, signedIn = false) {
  const state = { session: signedIn ? ({ user: {} } as unknown) : null };
  const auth = {
    signInWithPassword: vi.fn(async () => ({ error: null })),
    signUp: vi.fn(async () => ({ data: { user: { identities: [{}] }, session: null }, error: null })),
    resetPasswordForEmail: vi.fn(async () => ({ error: null })),
    exchangeCodeForSession: vi.fn(async () => {
      state.session = { user: {} };
      return { error: null };
    }),
    updateUser: vi.fn(async () => ({ error: null })),
    signInWithOAuth: vi.fn(async () => ({ data: { url: AUTHORIZE }, error: null })),
    signOut: vi.fn(async () => {
      state.session = null;
      return { error: null };
    }),
    getSession: vi.fn(async () => ({ data: { session: state.session }, error: null })),
    ...over,
  };
  return { client: { auth } as AuthClient, auth, state };
}

beforeEach(() => resetCodeExchanges());

describe("password visibility (shared Field)", () => {
  it("only secure fields get a control, with accessible labels, and it only changes masking", () => {
    expect(passwordToggle(undefined, false)).toBeNull();
    expect(passwordToggle(false, true)).toBeNull();
    expect(passwordToggle(true, false)).toEqual({
      secureTextEntry: true,
      text: "Show",
      accessibilityLabel: "Show password",
    });
    expect(passwordToggle(true, true)).toEqual({
      secureTextEntry: false,
      text: "Hide",
      accessibilityLabel: "Hide password",
    });
  });

  it("Field keeps the caller's value and props and toggles only secureTextEntry", () => {
    const ui = src("src/ui.tsx");
    const field = ui.slice(ui.indexOf("export function Field("), ui.indexOf("export function Button("));
    expect(field).toContain("{...input}");
    expect(field).toContain("secureTextEntry={toggle ? toggle.secureTextEntry : secureTextEntry}");
    expect(field).toContain("setVisible((v) => !v)");
    expect(field).not.toMatch(/onChangeText|setValue|value=/);
    expect(field).toContain('accessibilityRole="button"');
  });

  it("sign-in, sign-up, new password and repeat password fields are secure (so they get the control)", () => {
    expect(src("app/(auth)/sign-in.tsx").match(/secureTextEntry/g)).toHaveLength(1);
    expect(src("app/(auth)/sign-up.tsx").match(/secureTextEntry/g)).toHaveLength(1);
    expect(src("app/auth/reset.tsx").match(/secureTextEntry/g)).toHaveLength(2);
  });
});

describe("Google buttons", () => {
  it("sign-in and sign-up both show Continue with Google and use the browser session, not Linking.openURL", () => {
    for (const p of ["app/(auth)/sign-in.tsx", "app/(auth)/sign-up.tsx"]) {
      const s = src(p);
      expect(s, p).toContain('label="G  Continue with Google"');
      expect(s, p).toContain("openAuthSession");
      expect(s, p).not.toContain("openURL");
      expect(s, p).toMatch(/disabled=\{busy !== null\}/);
    }
    expect(src("src/lib/authClient.ts")).toContain("WebBrowser.openAuthSessionAsync(url, redirectUrl");
  });

  it("the sign-up screen sends the 18+ box to the Google flow", () => {
    expect(src("app/(auth)/sign-up.tsx")).toContain(
      "continueWithGoogleSignUp(\n      authClient,\n      openAuthSession,\n      callbackUrl(),\n      adult,\n      googleOptions,\n    )",
    );
  });
});

describe("Google sign-up requires the 18+ declaration", () => {
  it("without the box ticked nothing is sent and the message says why", async () => {
    const { client, auth } = fakeAuth();
    const open = vi.fn<OpenAuthSession>();
    const r = await continueWithGoogleSignUp(client, open, CALLBACK, false);
    expect(r).toEqual({ ok: false, message: ADULT_REQUIRED_GOOGLE, fields: { adult: ADULT_REQUIRED } });
    expect(auth.signInWithOAuth).not.toHaveBeenCalled();
    expect(open).not.toHaveBeenCalled();
  });

  it("with the box ticked it runs the same Google flow (new or existing account)", async () => {
    const { client, auth } = fakeAuth();
    const open = vi.fn<OpenAuthSession>(async () => ({ type: "success", url: `${CALLBACK}?code=new-user` }));
    expect(await continueWithGoogleSignUp(client, open, CALLBACK, true)).toEqual({ ok: true });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("new-user");
  });
});

describe("Google browser session", () => {
  it("opens Supabase's authorize URL with the app callback and exchanges the returned code", async () => {
    const { client, auth } = fakeAuth();
    const open = vi.fn<OpenAuthSession>(async () => ({ type: "success", url: `${CALLBACK}?code=abc123` }));
    expect(await continueWithGoogle(client, open, CALLBACK)).toEqual({ ok: true });
    expect(auth.signInWithOAuth).toHaveBeenCalledWith({
      provider: "google",
      options: { redirectTo: CALLBACK, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    expect(open).toHaveBeenCalledWith(AUTHORIZE, CALLBACK);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it("closing the browser is a cancellation, not an error, and nothing is exchanged", async () => {
    for (const type of ["dismiss", "cancel", "locked"]) {
      const { client, auth } = fakeAuth();
      const r = await continueWithGoogle(client, async () => ({ type }), CALLBACK);
      expect(r).toEqual({ ok: false, cancelled: true, message: GOOGLE_CANCELLED });
      expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    }
  });

  it("a browser that cannot open, a provider error and a disabled provider get safe messages", async () => {
    const { client } = fakeAuth();
    const broken = await continueWithGoogle(
      client,
      async () => {
        throw new Error("ActivityNotFoundException: secret detail");
      },
      CALLBACK,
    );
    expect(broken).toEqual({
      ok: false,
      message: `${GOOGLE_BROWSER_FAILED} (Reference: example.supabase.co)`,
    });
    expect(JSON.stringify(broken)).not.toContain("secret detail");

    const denied = await continueWithGoogle(
      client,
      async () => ({
        type: "success",
        url: `${CALLBACK}?error=access_denied&error_description=User%20denied%20sk_live_xyz`,
      }),
      CALLBACK,
    );
    expect(denied.ok).toBe(false);
    expect(!denied.ok && denied.message).toBe(classifyAuthError({ code: "access_denied" }).message);
    expect(JSON.stringify(denied)).not.toContain("sk_live");

    const off = fakeAuth({
      signInWithOAuth: vi.fn(async () => ({
        data: { url: null },
        error: { code: "provider_disabled", message: "Unsupported provider: provider is not enabled" },
      })),
    });
    const r = await continueWithGoogle(off.client, vi.fn(), CALLBACK);
    expect(r).toEqual({ ok: false, message: classifyAuthError({ code: "provider_disabled" }).message });
  });

  it("refuses a second Google session while one is open", async () => {
    const { client } = fakeAuth();
    let finish!: (v: { type: string; url?: string }) => void;
    const open = vi.fn<OpenAuthSession>(() => new Promise((res) => (finish = res)));
    const first = continueWithGoogle(client, open, CALLBACK);
    await vi.waitFor(() => expect(open).toHaveBeenCalled());
    expect(await continueWithGoogle(client, open, CALLBACK)).toEqual({
      ok: false,
      message: GOOGLE_IN_PROGRESS,
    });
    finish({ type: "dismiss" });
    await first;
    expect(open).toHaveBeenCalledTimes(1);
  });
});

describe("PKCE code exchange", () => {
  it("the browser session and the callback route share one exchange for the same code", async () => {
    const { client, auth, state } = fakeAuth();
    let release!: () => void;
    vi.mocked(auth.exchangeCodeForSession).mockImplementation(
      () =>
        new Promise((res) => {
          release = () => {
            state.session = { user: {} };
            res({ error: null });
          };
        }),
    );
    const fromBrowser = continueWithGoogle(
      client,
      async () => ({ type: "success", url: `${CALLBACK}?code=same` }),
      CALLBACK,
    );
    await vi.waitFor(() => expect(auth.exchangeCodeForSession).toHaveBeenCalled());
    const fromRoute = completeOAuthLink(client, { code: "same" });
    const again = completeOAuthLink(client, { code: ["same"] });
    release();
    expect(await Promise.all([fromBrowser, fromRoute, again])).toEqual([
      { ok: true },
      { ok: true },
      { ok: true },
    ]);
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
    // A replay later in the same run still does not exchange again.
    expect(await completeEmailLink(client, { code: "same" })).toEqual({ ok: true });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledTimes(1);
  });

  it("a failed exchange can be retried (for example after a network error)", async () => {
    const { client, auth } = fakeAuth();
    vi.mocked(auth.exchangeCodeForSession)
      .mockImplementationOnce(async () => {
        throw Object.assign(new TypeError("Failed to fetch"), { name: "AuthRetryableFetchError" });
      })
      .mockImplementationOnce(async () => ({ error: null }));
    const first = await exchangeCodeOnce(client, "retry");
    expect(first).toEqual({ ok: false, message: classifyAuthError({ message: "Failed to fetch" }).message });
    expect(await exchangeCodeOnce(client, "retry")).toEqual({ ok: true });
  });

  it("reads codes and errors from the query or the fragment, never throwing on odd links", () => {
    expect(parseAuthCallback(`${CALLBACK}?code=q1`)).toEqual({ code: "q1" });
    expect(
      parseAuthCallback(`${CALLBACK}#error=access_denied&error_code=otp_expired&error_description=x`),
    ).toEqual({
      error: "access_denied",
      errorCode: "otp_expired",
      errorDescription: "x",
    });
    expect(parseAuthCallback("rentmate://auth/callback?%%%")).toEqual({});
    expect(parseAuthCallback({ code: ["a", "b"] })).toEqual({ code: "a" });
  });

  it("routes use their own query, or else a cold-start deep link for the same path (with fragment errors)", () => {
    const url = "rentmate://auth/reset#error=access_denied&error_code=otp_expired";
    expect(callbackForRoute({}, url, AUTH_RESET_PATH)).toEqual({
      error: "access_denied",
      errorCode: "otp_expired",
    });
    expect(callbackForRoute({ code: "r" }, url, AUTH_RESET_PATH)).toEqual({ code: "r" });
    expect(callbackForRoute({}, "rentmate://auth/callback?code=x", AUTH_RESET_PATH)).toEqual({});
    expect(callbackParams({ code: "c" })).toEqual({
      code: "c",
      error_code: undefined,
      error: undefined,
      error_description: undefined,
    });
  });

  it("missing and expired codes are explained without calling Supabase for errors", async () => {
    const { client, auth } = fakeAuth();
    expect(await completeOAuthLink(client, {})).toEqual({ ok: false, message: LINK_INCOMPLETE });
    const expired = await completeOAuthLink(client, `${CALLBACK}?error_code=otp_expired&error=access_denied`);
    expect(expired).toEqual({ ok: false, message: classifyAuthError({ code: "otp_expired" }).message });
    expect(auth.exchangeCodeForSession).not.toHaveBeenCalled();
    vi.mocked(auth.exchangeCodeForSession).mockResolvedValueOnce({ error: { code: "flow_state_expired" } });
    expect(await completeOAuthLink(client, { code: "old" })).toEqual({
      ok: false,
      message: classifyAuthError({ code: "flow_state_expired" }).message,
    });
  });
});

describe("password recovery", () => {
  it("request: accepted the same way for any address (no account enumeration)", async () => {
    const { client, auth } = fakeAuth();
    expect(await requestPasswordReset(client, " anyone@example.com ", "rentmate://auth/reset")).toEqual({
      ok: true,
    });
    expect(auth.resetPasswordForEmail).toHaveBeenCalledWith("anyone@example.com", {
      redirectTo: "rentmate://auth/reset",
    });
    const limited = fakeAuth({
      resetPasswordForEmail: vi.fn(async () => ({
        error: { code: "over_email_send_rate_limit", status: 429 },
      })),
    });
    const r = await requestPasswordReset(limited.client, "a@example.com", "rentmate://auth/reset");
    expect(r).toEqual({
      ok: false,
      message: classifyAuthError({ code: "over_email_send_rate_limit" }).message,
    });
    expect(src("app/(auth)/forgot-password.tsx")).toContain("If {email.trim()} has a RentMate account");
  });

  it("callback: the reset link's code opens the recovery session once; expired or other-device links explain", async () => {
    const { client, auth } = fakeAuth();
    expect(await completeEmailLink(client, "rentmate://auth/reset?code=rec")).toEqual({ ok: true });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("rec");
    vi.mocked(auth.exchangeCodeForSession).mockResolvedValueOnce({
      error: {
        code: "bad_code_verifier",
        message: "code challenge does not match previously saved code verifier",
      },
    });
    const other = await completeEmailLink(client, { code: "elsewhere" });
    expect(other).toEqual({ ok: false, message: classifyAuthError({ code: "bad_code_verifier" }).message });
  });

  it("update: success only when Supabase confirms; a missing recovery session is explained", async () => {
    const { client, auth } = fakeAuth();
    expect(await setNewPassword(client, "newpass123", "newpass123")).toEqual({ ok: true });
    expect(auth.updateUser).toHaveBeenCalledWith({ password: "newpass123" });
    const gone = fakeAuth({
      updateUser: vi.fn(async () => ({
        error: { name: "AuthSessionMissingError", message: "Auth session missing!" },
      })),
    });
    const r = await setNewPassword(gone.client, "newpass123", "newpass123");
    expect(r).toEqual({ ok: false, message: classifyAuthError({ name: "AuthSessionMissingError" }).message });
    const reset = src("app/auth/reset.tsx");
    // Success is shown only in the r.ok branch, after the recovery session ends; then the member signs in again.
    expect(reset).toMatch(
      /if \(r\.ok\) \{[^}]*return setPhase\(\(await endRecoverySession\(authClient\)\) \? "done" : "done-signed-in"\);/,
    );
    // Only the r.ok branch can reach either success state.
    expect(reset.match(/setPhase\("done/g) ?? []).toHaveLength(0);
    expect(reset).toMatch(/<Link href="\/home" replace asChild>\s+<Button label="Continue"/);
    expect(reset).toContain("Password changed");
    expect(reset).toMatch(/<Link href="\/sign-in" replace asChild>\s+<Button label="Sign in"/);
  });

  it("the callback and reset routes read the deep link that opened them (cold start)", () => {
    for (const [p, path] of [
      ["app/auth/callback.tsx", "AUTH_CALLBACK_PATH"],
      ["app/auth/reset.tsx", "AUTH_RESET_PATH"],
    ]) {
      const s = src(p);
      expect(s, p).toContain("Linking.useLinkingURL()");
      expect(s, p).toContain(`callbackForRoute(params, linkingUrl, ${path})`);
    }
    expect(AUTH_CALLBACK_PATH).toBe("auth/callback");
  });
});

describe("authentication error messages", () => {
  const cases: [Parameters<typeof classifyAuthError>[0], string][] = [
    [{ code: "invalid_credentials", message: "Invalid login credentials" }, "invalid_credentials"],
    [{ code: "email_not_confirmed" }, "email_not_confirmed"],
    [{ code: "provider_disabled" }, "provider_disabled"],
    [{ message: "Unsupported provider: provider is not enabled" }, "provider_disabled"],
    [{ code: "signup_disabled" }, "signup_disabled"],
    [{ message: "Signups not allowed for this instance" }, "signup_disabled"],
    [{ code: "email_address_invalid" }, "invalid_email"],
    [{ message: "Unable to validate email address: invalid format" }, "invalid_email"],
    [{ code: "weak_password" }, "weak_password"],
    [{ code: "user_already_exists" }, "already_registered"],
    [{ code: "email_exists" }, "already_registered"],
    [{ code: "over_request_rate_limit", status: 429 }, "rate_limited"],
    [{ code: "over_email_send_rate_limit" }, "email_rate_limited"],
    [{ name: "AuthRetryableFetchError", message: "Failed to fetch" }, "network"],
    [{ message: "Network request failed" }, "network"],
    [{ message: "redirect_to is not allowed" }, "invalid_redirect"],
    [{ code: "otp_expired" }, "link_expired"],
    [{ code: "flow_state_expired" }, "link_expired"],
    [{ code: "bad_code_verifier" }, "link_other_device"],
    [{ code: "flow_state_not_found" }, "link_other_device"],
    [{ name: "AuthSessionMissingError", message: "Auth session missing!" }, "session_missing"],
    [{ code: "session_not_found" }, "session_missing"],
    [{ code: "access_denied" }, "oauth_cancelled"],
    [{ code: "bad_oauth_state" }, "oauth_failed"],
  ];
  it.each(cases)("%j → %s", (err, kind) => {
    const p = classifyAuthError(err);
    expect(p.kind).toBe(kind);
    expect(p.message).not.toBe(classifyAuthError({ message: "?" }).message);
  });

  it("unknown failures fall back to a generic message; raw server text is never echoed", () => {
    const raw = { message: "pq: duplicate key value violates unique constraint users_pkey token=eyJabc" };
    const p = classifyAuthError(raw);
    expect(p.kind).toBe("unknown");
    expect(p.message).toBe("Something went wrong. Please try again.");
    for (const [err] of cases) expect(classifyAuthError(err).message).not.toMatch(/eyJ|token=|pq:/);
  });
});

describe("47a905f repair: email sign-in, sign-up and recovery outcomes", () => {
  it("email sign-in: success, invalid credentials, unconfirmed email, rate limit and network", async () => {
    const ok = fakeAuth();
    expect(await signIn(ok.client, " member@example.com ", "goodpass1")).toEqual({ ok: true });
    expect(ok.auth.signInWithPassword).toHaveBeenCalledWith({
      email: "member@example.com",
      password: "goodpass1",
    });
    for (const [err, kind] of [
      [
        { code: "invalid_credentials", status: 400, message: "Invalid login credentials" },
        "invalid_credentials",
      ],
      [{ code: "email_not_confirmed", status: 400 }, "email_not_confirmed"],
      [{ code: "over_request_rate_limit", status: 429 }, "rate_limited"],
      [
        { name: "AuthRetryableFetchError", message: "The request timed out. Check your connection." },
        "network",
      ],
    ] as const) {
      const { client } = fakeAuth({ signInWithPassword: vi.fn(async () => ({ error: err })) });
      const r = await signIn(client, "member@example.com", "goodpass1");
      expect(r, kind).toEqual({ ok: false, message: classifyAuthError(err).message });
    }
  });

  it("sign-up: created with confirmation required, duplicate account, weak password, signup disabled", async () => {
    const ok = fakeAuth();
    const input = { email: "new@example.com", password: "goodpass1", adultConfirmed: true };
    expect(await signUp(ok.client, input, CALLBACK)).toEqual({ ok: true, needsConfirmation: true });
    const dup = fakeAuth({
      signUp: vi.fn(async () => ({ data: { user: { identities: [] }, session: null }, error: null })),
    });
    expect(await signUp(dup.client, input, CALLBACK)).toEqual({
      ok: false,
      message: classifyAuthError({ code: "user_already_exists" }).message,
    });
    const weak = await signUp(ok.client, { ...input, password: "short" }, CALLBACK);
    expect(weak.ok === false && weak.fields?.password).toBeTruthy();
    const off = fakeAuth({
      signUp: vi.fn(async () => ({
        data: { user: null, session: null },
        error: { code: "signup_disabled" },
      })),
    });
    expect(await signUp(off.client, input, CALLBACK)).toEqual({
      ok: false,
      message: classifyAuthError({ code: "signup_disabled" }).message,
    });
    const screen = src("app/(auth)/sign-up.tsx");
    expect(screen).toContain("Your account is not active until you confirm your email");
    expect(screen).toMatch(/else if \(r\.needsConfirmation\) setSent\(true\)/);
  });

  it("server-side failures that used to show 'Something went wrong' now say what happened, with a safe reference", async () => {
    const cases = [
      [
        {
          code: "email_address_not_authorized",
          status: 400,
          message: "Email address a@b.co is not authorized",
        },
        "email_send_failed",
      ],
      [
        { code: "unexpected_failure", status: 500, message: "Error sending confirmation email" },
        "email_send_failed",
      ],
      [
        { code: "unexpected_failure", status: 500, message: "Database error saving new user" },
        "server_error",
      ],
      [{ name: "AuthUnknownError", status: 404, message: "Unexpected token <" }, "server_error"],
      [{ code: "captcha_failed", status: 400 }, "captcha_failed"],
    ] as const;
    for (const [err, kind] of cases) {
      expect(classifyAuthError(err).kind, kind).toBe(kind);
      const { client } = fakeAuth({
        signUp: vi.fn(async () => ({ data: { user: null, session: null }, error: err })),
      });
      const r = await signUp(
        client,
        { email: "x@example.com", password: "goodpass1", adultConfirmed: true },
        CALLBACK,
      );
      expect(r.ok).toBe(false);
      const message = r.ok ? "" : (r.message ?? "");
      expect(message).toContain(classifyAuthError(err).message);
      expect(message).toMatch(/\(Reference: [A-Za-z0-9_ ·]+\)$/);
      expect(message).not.toMatch(/a@b\.co|Unexpected token|Database error/);
    }
    expect(errorReference({ code: "unexpected_failure", status: 500, name: "AuthApiError" })).toBe(
      "unexpected_failure · 500 · AuthApiError",
    );
    expect(errorReference({ code: "x@y.com", status: 0, name: "eyJabc" })).toBe("no-code");
    expect(errorReference(null)).toBe("no-code");
    // Specific, user-actionable kinds are not cluttered with a reference.
    const { client } = fakeAuth({
      signInWithPassword: vi.fn(async () => ({ error: { code: "invalid_credentials" } })),
    });
    const r = await signIn(client, "a@example.com", "goodpass1");
    expect(r.ok === false && r.message).not.toContain("Reference");
  });

  it("failures are recorded in Diagnostics by kind and reference only (no email, password or token)", async () => {
    clearDiagnostics();
    const { client } = fakeAuth({
      signInWithPassword: vi.fn(async () => ({
        error: {
          code: "unexpected_failure",
          status: 500,
          message: "boom for secret@example.com token=eyJhbGciOi.x.y",
        },
      })),
    });
    await signIn(client, "secret@example.com", "hunter2pass");
    const text = diagnosticsText();
    expect(text).toContain("sign-in failed");
    expect(text).toContain('"kind":"server_error"');
    expect(text).not.toMatch(/secret@example\.com|hunter2pass|eyJ/);
  });

  it("password reset: request, Supabase's flow id is used for the exchange, success ends the recovery session", async () => {
    const { client, auth } = fakeAuth();
    expect(
      await completeEmailLink(
        client,
        "rentmate://auth/reset?code=rc1&sb_flow_id=0123456789abcdef0123456789abcdef",
      ),
    ).toEqual({ ok: true });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("rc1", {
      flowId: "0123456789abcdef0123456789abcdef",
    });
    expect(await setNewPassword(client, "newpass123", "newpass123")).toEqual({ ok: true });
    expect(await endRecoverySession(client)).toBe(true);
    expect(auth.signOut).toHaveBeenCalledWith({ scope: "local" });
    // Signing out threw before the session was removed: still signed in, so the screen says so.
    const throws = fakeAuth(
      {
        signOut: vi.fn(async () => {
          throw new Error("offline");
        }),
      },
      true,
    );
    expect(await endRecoverySession(throws.client)).toBe(false);
    // The server call failed but the local session was already removed (supabase-js 2.119 removes it first): the
    // phone is signed out, so the screen offers "Sign in", not "you are still signed in" (seventh review).
    const errsButSignedOut = fakeAuth({}, true);
    vi.mocked(errsButSignedOut.auth.signOut).mockImplementation(async () => {
      errsButSignedOut.state.session = null;
      return { error: { name: "AuthRetryableFetchError", status: 0 } };
    });
    expect(await endRecoverySession(errsButSignedOut.client)).toBe(true);
  });

  it("an expired reset link and a reused code are explained, and a later exchange of a new code still works", async () => {
    const { client, auth } = fakeAuth();
    const expired = await completeEmailLink(
      client,
      "rentmate://auth/reset#error=access_denied&error_code=otp_expired",
    );
    expect(expired).toEqual({ ok: false, message: classifyAuthError({ code: "otp_expired" }).message });
    vi.mocked(auth.exchangeCodeForSession).mockResolvedValueOnce({
      error: { code: "flow_state_not_found", status: 404 },
    });
    expect(await completeEmailLink(client, { code: "used" })).toEqual({
      ok: false,
      message: classifyAuthError({ code: "flow_state_not_found" }).message,
    });
    expect(await completeEmailLink(client, { code: "fresh" })).toEqual({ ok: true });
  });

  it("every auth screen ignores a second tap while a request runs and shows a loading state", () => {
    for (const p of [
      "app/(auth)/sign-in.tsx",
      "app/(auth)/sign-up.tsx",
      "app/(auth)/forgot-password.tsx",
      "app/auth/reset.tsx",
    ]) {
      const s = src(p);
      expect(s, p).toMatch(/if \(!authClient \|\| busy\) return;/);
      expect(s, p).toMatch(/busy=\{busy/);
    }
  });
});

describe("supabase-js 2.119 PKCE flow ids", () => {
  it("the installed SDK accepts exchangeCodeForSession(code, { flowId }) and signInWithOAuth returns a flowId", () => {
    const dts = readFileSync(
      join(root, "node_modules", "@supabase", "auth-js", "dist", "main", "GoTrueClient.d.ts"),
      "utf8",
    );
    expect(dts).toMatch(/exchangeCodeForSession\(authCode: string, options\?: \{\s+flowId\?: string;\s+\}\)/);
    const types = readFileSync(
      join(root, "node_modules", "@supabase", "auth-js", "dist", "main", "lib", "types.d.ts"),
      "utf8",
    );
    expect(types).toContain("flowId?: string | null;");
  });

  it("Google exchanges with the flow id signInWithOAuth returned", async () => {
    const flowId = "abcdef0123456789abcdef0123456789";
    const { client, auth } = fakeAuth({
      signInWithOAuth: vi.fn(async () => ({ data: { url: AUTHORIZE, flowId }, error: null })),
    });
    const r = await continueWithGoogle(
      client,
      async () => ({ type: "success", url: `${CALLBACK}?code=g1` }),
      CALLBACK,
    );
    expect(r).toEqual({ ok: true });
    expect(auth.exchangeCodeForSession).toHaveBeenCalledWith("g1", { flowId });
  });

  it("without a flow id (or with a malformed one) the SDK's default verifier lookup is used", async () => {
    const { client, auth } = fakeAuth();
    await completeEmailLink(client, `${CALLBACK}?code=c1`);
    await completeEmailLink(client, `${CALLBACK}?code=c2&sb_flow_id=bad%20id!`);
    await completeEmailLink(client, { code: "c3", sb_flow_id: "x" });
    expect(vi.mocked(auth.exchangeCodeForSession).mock.calls).toEqual([["c1"], ["c2"], ["c3"]]);
    expect(validFlowId("0123456789abcdef")).toBe("0123456789abcdef");
    expect(validFlowId("short")).toBeUndefined();
    expect(validFlowId(null)).toBeUndefined();
  });

  it("a verifier missing on this phone (other device, cleared storage, evicted flow) is explained", async () => {
    const { client, auth } = fakeAuth();
    vi.mocked(auth.exchangeCodeForSession).mockResolvedValueOnce({
      error: {
        name: "AuthPKCECodeVerifierMissingError",
        code: "pkce_code_verifier_not_found",
        status: 400,
        message: "PKCE code verifier not found in storage.",
      },
    });
    const r = await completeEmailLink(client, { code: "lost" });
    expect(classifyAuthError({ code: "pkce_code_verifier_not_found" }).kind).toBe("link_other_device");
    expect(r).toEqual({
      ok: false,
      message: classifyAuthError({ code: "pkce_code_verifier_not_found" }).message,
    });
  });
});

describe("Google: which Supabase project a build talks to", () => {
  it("names the project from the authorization URL without any key", () => {
    expect(authProjectOf("https://wgoscvlghavqepaojeao.supabase.co/auth/v1/authorize?provider=google")).toBe(
      "wgoscvlghavqepaojeao",
    );
    expect(authProjectOf("https://auth.example.com/auth/v1/authorize")).toBe("auth.example.com");
    expect(authProjectOf("not a url")).toBe("unknown");
  });

  it("records the project and the browser result in Diagnostics, never the URL's code challenge", async () => {
    clearDiagnostics();
    const { client } = fakeAuth({
      signInWithOAuth: vi.fn(async () => ({
        data: {
          url: "https://wgoscvlghavqepaojeao.supabase.co/auth/v1/authorize?provider=google&code_challenge=SECRETCHALLENGE123",
        },
        error: null,
      })),
    });
    await continueWithGoogle(client, async () => ({ type: "dismiss" }), CALLBACK);
    const text = diagnosticsText();
    expect(text).toContain('google: opening browser {"project":"wgoscvlghavqepaojeao"}');
    expect(text).toContain('"result":"dismiss"');
    expect(text).not.toContain("SECRETCHALLENGE123");
  });

  it("refuses an authorization URL that is not https", async () => {
    const { client } = fakeAuth({
      signInWithOAuth: vi.fn(async () => ({ data: { url: "rentmate://evil" }, error: null })),
    });
    const open = vi.fn<OpenAuthSession>();
    const r = await continueWithGoogle(client, open, CALLBACK);
    expect(r.ok).toBe(false);
    expect(open).not.toHaveBeenCalled();
  });
});

describe("eighth review: small fixes", () => {
  it("the code cache never forgets an exchange that is still in progress", async () => {
    const { client, auth } = fakeAuth();
    let release!: () => void;
    vi.mocked(auth.exchangeCodeForSession).mockImplementationOnce(
      () => new Promise((res) => (release = () => res({ error: null }))),
    );
    const slow = exchangeCodeOnce(client, "slow-code");
    for (let i = 0; i < 30; i++) await exchangeCodeOnce(client, `c${i}`);
    // The slow exchange is still the one a second caller joins (no second exchange of the same code).
    const again = exchangeCodeOnce(client, "slow-code");
    release();
    expect(await Promise.all([slow, again])).toEqual([{ ok: true }, { ok: true }]);
    expect(
      vi.mocked(auth.exchangeCodeForSession).mock.calls.filter((c) => c[0] === "slow-code"),
    ).toHaveLength(1);
  });

  it("Supabase's email-not-authorized wording is recognised with or without the address, other 'not authorized' is not", () => {
    for (const m of ["Email address not authorized", 'Email address "a@b.co" is not authorized'])
      expect(classifyAuthError({ message: m }).kind, m).toBe("email_send_failed");
    for (const m of ["User not authorized", "Provider is not authorized"])
      expect(classifyAuthError({ message: m }).kind, m).not.toBe("email_send_failed");
  });
});
