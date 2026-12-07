/**
 * Android authentication on the existing Supabase Auth, following the Soulmate-AI-derived web flow: email sign-up with
 * an explicit 18+ declaration and email confirmation, email sign-in, password reset, and Google OAuth. Validation and
 * messages come from the web's shared rules (apps/web/src/auth.ts). The client is passed in so every flow is testable.
 *
 * Email links and OAuth return to the app as rentmate://auth/callback (and rentmate://auth/reset for password reset)
 * with a one-time PKCE code. Both URLs must be listed under Supabase Auth -> URL Configuration -> Redirect URLs.
 *
 * Google OAuth runs in an in-app browser authentication session (expo-web-browser, Android Custom Tabs). The session
 * returns the rentmate://auth/callback URL, whose code is exchanged here. Android may also deliver the same link to the
 * auth/callback route, so every code is exchanged at most once per app run (`exchangeCodeOnce`).
 */
import { record } from "./diagnostics";
import { classifyAuthError, emailProblem, looksLikeExistingAccount, passwordProblem } from "./shared";

type AuthErr = { code?: string; message?: string; status?: number; name?: string } | null;

/** The subset of supabase-js auth used here (structural, so a test double fits). */
export interface AuthClient {
  auth: {
    signInWithPassword(c: { email: string; password: string }): PromiseLike<{ error: AuthErr }>;
    signUp(c: { email: string; password: string; options?: { emailRedirectTo?: string } }): PromiseLike<{
      data: { user: { identities?: unknown[] | null } | null; session: unknown };
      error: AuthErr;
    }>;
    resetPasswordForEmail(email: string, o?: { redirectTo?: string }): PromiseLike<{ error: AuthErr }>;
    exchangeCodeForSession(code: string, options?: { flowId?: string }): PromiseLike<{ error: AuthErr }>;
    signOut(options?: { scope?: "global" | "local" | "others" }): PromiseLike<{ error: AuthErr }>;
    getSession(): PromiseLike<{ data: { session: unknown }; error?: AuthErr }>;
    updateUser(attrs: { password: string }): PromiseLike<{ error: AuthErr }>;
    signInWithOAuth(c: {
      provider: "google";
      options: { redirectTo: string; skipBrowserRedirect: true; queryParams?: Record<string, string> };
    }): PromiseLike<{ data: { url: string | null; flowId?: string | null }; error: AuthErr }>;
  };
}

export const AUTH_CALLBACK_PATH = "auth/callback";
export const AUTH_RESET_PATH = "auth/reset";
export const ADULT_REQUIRED = "Please confirm that you are 18 or older.";
/** Shown when "Continue with Google" is pressed on the sign-up screen before the 18+ box is ticked. */
export const ADULT_REQUIRED_GOOGLE =
  'Please tick "I confirm that I am 18 or older" before continuing with Google.';
export const LINK_INCOMPLETE = "This link is incomplete or was already used. Please sign in instead.";
export const GOOGLE_CANCELLED = "Google sign-in was cancelled. Nothing was changed.";
export const GOOGLE_BROWSER_FAILED = "Could not open Google sign-in. Check your browser and try again.";
export const GOOGLE_IN_PROGRESS = "Google sign-in is already open. Finish or close it first.";
export const GOOGLE_TIMED_OUT = "Google sign-in took too long. Close the browser and try again.";

export type FieldErrors = { email?: string | null; password?: string | null; adult?: string | null };
export type AuthResult = { ok: true } | { ok: false; message?: string; fields?: FieldErrors };

type Failure = { ok: false; message?: string; fields?: FieldErrors };
/** Kinds whose cause is on the server or in project settings: the message carries a short, safe reference. */
const REFERENCED = new Set([
  "unknown",
  "server_error",
  "email_send_failed",
  "captcha_failed",
  "invalid_redirect",
]);

/**
 * A short reference for support: the Supabase error code, HTTP status and error class only (never the message text,
 * which can quote an email address). Lets a tester read the real cause off the screen.
 */
export function errorReference(e: unknown): string {
  const err = (e ?? {}) as { code?: unknown; status?: unknown; name?: unknown };
  const parts = [
    typeof err.code === "string" && /^[a-z0-9_]{1,40}$/i.test(err.code) ? err.code : null,
    typeof err.status === "number" && err.status > 0 ? String(err.status) : null,
    typeof err.name === "string" && /^Auth[A-Za-z]{1,40}$/.test(err.name) ? err.name : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" · ") : "no-code";
}

/** Maps an error to a safe message, records its shape in Diagnostics, and adds a reference where it helps. */
function fail(e: unknown, op = "auth"): Failure {
  const problem = classifyAuthError(e as AuthErr);
  const ref = errorReference(e);
  record("auth", `${op} failed`, { kind: problem.kind, ref });
  return {
    ok: false,
    message: REFERENCED.has(problem.kind) ? `${problem.message} (Reference: ${ref})` : problem.message,
  };
}

export async function signIn(client: AuthClient, email: string, password: string): Promise<AuthResult> {
  const problem = emailProblem(email);
  if (problem || !password) {
    return { ok: false, fields: { email: problem, password: password ? null : "Enter your password." } };
  }
  try {
    const { error } = await client.auth.signInWithPassword({ email: email.trim(), password });
    return error ? fail(error, "sign-in") : { ok: true };
  } catch (e) {
    return fail(e, "sign-in");
  }
}

export type SignUpResult = { ok: true; needsConfirmation: boolean } | Extract<AuthResult, { ok: false }>;

/** Nothing is sent to Supabase unless the explicit 18+ declaration is ticked (same rule as the web sign-up). */
export async function signUp(
  client: AuthClient,
  input: { email: string; password: string; adultConfirmed: boolean },
  redirectTo: string,
): Promise<SignUpResult> {
  const fields: FieldErrors = {
    email: emailProblem(input.email),
    password: passwordProblem(input.password),
    adult: input.adultConfirmed ? null : ADULT_REQUIRED,
  };
  if (fields.email || fields.password || fields.adult) return { ok: false, fields };
  try {
    const { data, error } = await client.auth.signUp({
      email: input.email.trim(),
      password: input.password,
      options: { emailRedirectTo: redirectTo },
    });
    if (error) return fail(error, "sign-up") as SignUpResult;
    if (looksLikeExistingAccount(data.user)) return fail({ code: "user_already_exists" }) as SignUpResult;
    return { ok: true, needsConfirmation: !data.session };
  } catch (e) {
    return fail(e, "sign-up") as SignUpResult;
  }
}

/** Always answers the same way whether or not the email has an account, so it reveals nothing about members. */
export async function requestPasswordReset(
  client: AuthClient,
  email: string,
  redirectTo: string,
): Promise<AuthResult> {
  const problem = emailProblem(email);
  if (problem) return { ok: false, fields: { email: problem } };
  try {
    const { error } = await client.auth.resetPasswordForEmail(email.trim(), { redirectTo });
    // Rate limits and network problems are worth showing; "no such user" never is (Supabase does not report it).
    return error ? fail(error, "password reset request") : { ok: true };
  } catch (e) {
    return fail(e, "password reset request");
  }
}

type Params = Record<string, string | string[] | undefined>;
const one = (v?: string | string[]) => (Array.isArray(v) ? v[0] : v) || undefined;

/** What an auth link carried back: a PKCE code, or Supabase's / the provider's error parameters. */
export interface AuthCallback {
  code?: string;
  errorCode?: string;
  error?: string;
  errorDescription?: string;
  /** Supabase's PKCE flow id (sb_flow_id), when the redirect carries one: picks this flow's stored verifier. */
  flowId?: string;
}

/**
 * Reads the code and error parameters from a callback URL (query string and fragment; Supabase puts errors in either)
 * or from route parameters. Never throws on a malformed URL.
 */
export function parseAuthCallback(input: string | Params): AuthCallback {
  let get: (k: string) => string | undefined;
  if (typeof input === "string") {
    const q = input.indexOf("?");
    const h = input.indexOf("#");
    const query = q < 0 ? "" : input.slice(q + 1, h > q ? h : undefined);
    const hash = h < 0 ? "" : input.slice(h + 1);
    let qp: URLSearchParams, hp: URLSearchParams;
    try {
      qp = new URLSearchParams(query);
      hp = new URLSearchParams(hash);
    } catch {
      return {};
    }
    get = (k) => qp.get(k) || hp.get(k) || undefined;
  } else {
    get = (k) => one(input[k]);
  }
  return {
    code: get("code"),
    errorCode: get("error_code"),
    error: get("error"),
    errorDescription: get("error_description"),
    flowId: validFlowId(get("sb_flow_id")),
  };
}

/**
 * supabase-js 2.119's PKCE flow-id format. With an explicit flow id the SDK reads only that flow's verifier and fails
 * if it is malformed or missing, so a malformed `sb_flow_id` from a link is ignored (the SDK then uses its most recent
 * verifier, as without the parameter) instead of failing the exchange.
 */
const FLOW_ID = /^[A-Za-z0-9_-]{8,64}$/;
export function validFlowId(v: string | null | undefined): string | undefined {
  return typeof v === "string" && FLOW_ID.test(v) ? v : undefined;
}

/**
 * The callback for a route: its query parameters, or else the deep link that opened it when that link is for the same
 * path (Supabase may put error parameters in the fragment, which routes do not receive).
 */
export function callbackForRoute(params: Params, linkingUrl: string | null, path: string): AuthCallback {
  const fromRoute = parseAuthCallback(params);
  if (fromRoute.code || fromRoute.errorCode || fromRoute.error || fromRoute.errorDescription)
    return fromRoute;
  if (linkingUrl && linkingUrl.split(/[?#]/)[0].endsWith(path)) return parseAuthCallback(linkingUrl);
  return fromRoute;
}

/** Turns a parsed callback back into parameters for completeEmailLink. */
export function callbackParams(c: AuthCallback): Params {
  return {
    code: c.code,
    error_code: c.errorCode,
    error: c.error,
    error_description: c.errorDescription,
    sb_flow_id: c.flowId,
  };
}

/**
 * One exchange per code per app run. The browser session and the auth/callback route can both see the same link (and
 * a route can mount twice); the second caller gets the first caller's result instead of a second exchange, which
 * Supabase would refuse because a PKCE code and its verifier are single-use. A failed exchange is forgotten so the
 * member can retry after, say, a network error. A code that already succeeded is only reported as a success while
 * this phone still has a session (seventh review): re-opening an old link after signing out says the link was used.
 * At most MAX_REMEMBERED codes are kept.
 */
const exchanges = new Map<string, { run: Promise<AuthResult>; settled: boolean }>();
/** Exchanges that have started and not yet finished (continueWithGoogle waits for them after a dismissed browser). */
const pending = new Set<Promise<AuthResult>>();
const MAX_REMEMBERED = 20;

export function exchangeCodeOnce(client: AuthClient, code: string, flowId?: string): Promise<AuthResult> {
  const known = exchanges.get(code);
  if (known && !known.settled) return known.run;
  if (known) {
    return known.run.then(async (r) =>
      r.ok && !(await hasSession(client)) ? { ok: false, message: LINK_INCOMPLETE } : r,
    );
  }
  const run = (async (): Promise<AuthResult> => {
    try {
      const { error } = await (flowId
        ? client.auth.exchangeCodeForSession(code, { flowId })
        : client.auth.exchangeCodeForSession(code));
      return error ? fail(error, "link") : { ok: true };
    } catch (e) {
      return fail(e, "link");
    }
  })();
  const entry = { run, settled: false };
  exchanges.set(code, entry);
  pending.add(run);
  // Eighth review: only settled codes are forgotten to keep the map small; an exchange in progress always stays.
  if (exchanges.size > MAX_REMEMBERED) {
    for (const [k, v] of exchanges) {
      if (exchanges.size <= MAX_REMEMBERED) break;
      if (v.settled) exchanges.delete(k);
    }
  }
  void run.then((r) => {
    entry.settled = true;
    pending.delete(run);
    if (!r.ok) exchanges.delete(code);
  });
  return run;
}

/** Whether this phone has a Supabase session now. False when the SDK reports an error or throws. */
async function hasSession(client: AuthClient): Promise<boolean> {
  try {
    const { data } = await client.auth.getSession();
    return Boolean(data?.session);
  } catch {
    return false;
  }
}

/** For tests: forget earlier exchanges. */
export function resetCodeExchanges() {
  exchanges.clear();
  pending.clear();
}

/** Finishes an email link or OAuth callback: exchanges the one-time PKCE code for a session on this device. */
export async function completeEmailLink(client: AuthClient, params: Params | string): Promise<AuthResult> {
  const p = parseAuthCallback(params);
  // Provider and Supabase errors are mapped to safe messages; the raw description is never shown.
  if (p.errorCode || p.error || p.errorDescription) {
    return fail({ code: p.errorCode ?? p.error, message: p.errorDescription ?? "" }, "link");
  }
  if (!p.code) return { ok: false, message: LINK_INCOMPLETE };
  return exchangeCodeOnce(client, p.code, p.flowId);
}

/** Sets a new password for the signed-in (recovery) session, with the same password rules as sign-up. */
export async function setNewPassword(
  client: AuthClient,
  password: string,
  repeat: string,
): Promise<AuthResult> {
  const problem =
    passwordProblem(password) ?? (password === repeat ? null : "The two passwords don't match.");
  if (problem) return { ok: false, fields: { password: problem } };
  try {
    const { error } = await client.auth.updateUser({ password });
    return error ? fail(error, "password update") : { ok: true };
  } catch (e) {
    return fail(e, "password update");
  }
}

/**
 * After a successful password change: ends the recovery session on this phone only (other devices are not signed out
 * here), so the member signs in again with the new password. Returns true when this phone has no session afterwards,
 * false when it is still signed in. supabase-js removes the local session before it calls the server, so a failed
 * server call (reported as an error) usually still leaves the phone signed out: the answer is read from the session
 * itself, not from the error (seventh review). Never throws.
 */
export async function endRecoverySession(client: AuthClient): Promise<boolean> {
  try {
    const { error } = await client.auth.signOut({ scope: "local" });
    if (error) record("auth", "recovery sign-out reported an error", { ref: errorReference(error) });
  } catch (e) {
    record("auth", "recovery sign-out failed", { ref: errorReference(e) });
  }
  const signedIn = await hasSession(client);
  if (signedIn) record("auth", "recovery session still present", {});
  return !signedIn;
}

/** The origin (scheme, host, port) of a URL, or null when it is not a valid absolute URL. */
export function originOf(url: string): string | null {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || u.protocol === "http:"
      ? `${u.protocol}//${u.host}`.toLowerCase()
      : null;
  } catch {
    return null;
  }
}

/**
 * Starts Google OAuth: asks Supabase for the Google authorization URL (PKCE) without opening it. The URL is opened only
 * when it is on the configured Supabase project's own origin (`authOrigin`, from EXPO_PUBLIC_SUPABASE_URL); without
 * one, only an https URL is accepted (seventh review).
 */
export async function signInWithGoogle(
  client: AuthClient,
  redirectTo: string,
  authOrigin?: string,
): Promise<{ ok: true; url: string; flowId?: string } | { ok: false; message?: string }> {
  try {
    const { data, error } = await client.auth.signInWithOAuth({
      provider: "google",
      options: { redirectTo, skipBrowserRedirect: true, queryParams: { prompt: "select_account" } },
    });
    if (error) return fail(error, "google start");
    if (!data.url) return { ok: false, message: "Google sign-in could not be started. Please try again." };
    const origin = originOf(data.url);
    const expected = authOrigin ? originOf(authOrigin) : null;
    if (!origin || (expected ? origin !== expected : !origin.startsWith("https://"))) {
      record("auth", "google start failed", { kind: "bad_authorize_url" });
      return { ok: false, message: "Google sign-in could not be started. Please try again." };
    }
    return { ok: true, url: data.url, flowId: validFlowId(data.flowId) };
  } catch (e) {
    return fail(e, "google start");
  }
}

/** expo-web-browser's openAuthSessionAsync, structurally (so a test double fits). */
export type OpenAuthSession = (
  url: string,
  redirectUrl: string,
) => Promise<{ type: string; url?: string | null }>;

export type GoogleResult = AuthResult | { ok: false; cancelled: true; message: string };

/** How the app opens Google (authClient.ts); tests pass their own. */
export interface GoogleOptions {
  /** The configured Supabase URL; the authorization URL must be on its origin. */
  authOrigin?: string;
  /** Give up waiting for the browser after this long (default 5 minutes); the member can try again. */
  timeoutMs?: number;
  /** After a dismissed browser, how long to wait for the app link to finish signing in (default 1.5 s). */
  settleMs?: number;
  /** Closes the browser session when it timed out (expo-web-browser's dismissAuthSession). */
  cancel?: () => void;
  sleep?: (ms: number) => Promise<void>;
}
const DEFAULT_GOOGLE_TIMEOUT_MS = 5 * 60_000;
const DEFAULT_SETTLE_MS = 1500;
const realSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
const TIMED_OUT = Symbol("timed out");

let googleInFlight = false;

/**
 * The Supabase project an authorization URL belongs to ("wgoscvlghavqepaojeao" for https://<ref>.supabase.co), or its
 * host for a custom domain. Public (it is in every request the app makes); recorded so a tester can see which project
 * a build talks to without reading any key.
 */
export function authProjectOf(url: string): string {
  const host = /^https?:\/\/([^/?#:]+)/i.exec(url)?.[1]?.toLowerCase() ?? "";
  const ref = /^([a-z0-9]{20})\.supabase\.co$/.exec(host)?.[1];
  return ref ?? (host || "unknown");
}

/**
 * Google sign-in or first-time sign-up through an in-app browser authentication session. Supabase creates the account
 * on the first Google sign-in and signs an existing member in otherwise; the app's own gates (18+ declaration, profile,
 * verification) still apply afterwards. Only one session runs at a time.
 */
export async function continueWithGoogle(
  client: AuthClient,
  openAuthSession: OpenAuthSession,
  redirectTo: string,
  options: GoogleOptions = {},
): Promise<GoogleResult> {
  if (googleInFlight) return { ok: false, message: GOOGLE_IN_PROGRESS };
  googleInFlight = true;
  const sleep = options.sleep ?? realSleep;
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    const start = await signInWithGoogle(client, redirectTo, options.authOrigin);
    if (!start.ok) return { ok: false, message: start.message };
    const project = authProjectOf(start.url);
    const hadSession = await hasSession(client);
    record("auth", "google: opening browser", { project });
    let result: { type: string; url?: string | null } | typeof TIMED_OUT;
    try {
      // Seventh review: the in-progress guard is released even if the browser session never reports back.
      const timedOut = new Promise<typeof TIMED_OUT>((resolve) => {
        timer = setTimeout(() => resolve(TIMED_OUT), options.timeoutMs ?? DEFAULT_GOOGLE_TIMEOUT_MS);
      });
      result = await Promise.race([openAuthSession(start.url, redirectTo), timedOut]);
    } catch (e) {
      record("auth", "google: browser failed", { project, ref: errorReference(e) });
      return { ok: false, message: `${GOOGLE_BROWSER_FAILED} (Reference: ${project})` };
    }
    if (result === TIMED_OUT) {
      record("auth", "google: timed out", { project });
      try {
        options.cancel?.();
      } catch {
        // Closing the browser is best effort; Android may not support it.
      }
      return { ok: false, message: GOOGLE_TIMED_OUT };
    }
    record("auth", "google: browser closed", { project, result: result.type });
    if (result.type !== "success" || !result.url) {
      // Seventh review: on Android the browser can report "dismiss" just before the app link that finishes the sign-in
      // arrives (the auth/callback route exchanges it). Wait for exchanges in progress, then briefly for a session,
      // before calling it cancelled.
      if (!hadSession && (await signedInAfterDismiss(client, options.settleMs ?? DEFAULT_SETTLE_MS, sleep))) {
        record("auth", "google: signed in by the app link", { project });
        return { ok: true };
      }
      return { ok: false, cancelled: true, message: GOOGLE_CANCELLED };
    }
    // Exchange with this flow's own verifier (supabase-js returns its flow id), so a password-reset or sign-up email
    // requested meanwhile cannot have replaced the verifier this code needs.
    const back = parseAuthCallback(result.url);
    return await completeEmailLink(client, callbackParams({ ...back, flowId: back.flowId ?? start.flowId }));
  } finally {
    if (timer) clearTimeout(timer);
    googleInFlight = false;
  }
}

/** After a dismissed browser: waits for exchanges in progress, then up to `settleMs` for a session to appear. */
async function signedInAfterDismiss(
  client: AuthClient,
  settleMs: number,
  sleep: (ms: number) => Promise<void>,
): Promise<boolean> {
  await Promise.allSettled([...pending]);
  for (let waited = 0; ; waited += 250) {
    if (await hasSession(client)) return true;
    if (waited >= settleMs) return false;
    await sleep(250);
    await Promise.allSettled([...pending]);
  }
}

/** The sign-up screen's Google button: the 18+ box must be ticked before anything is sent anywhere. */
export async function continueWithGoogleSignUp(
  client: AuthClient,
  openAuthSession: OpenAuthSession,
  redirectTo: string,
  adultConfirmed: boolean,
  options: GoogleOptions = {},
): Promise<GoogleResult> {
  if (!adultConfirmed)
    return { ok: false, message: ADULT_REQUIRED_GOOGLE, fields: { adult: ADULT_REQUIRED } };
  return continueWithGoogle(client, openAuthSession, redirectTo, options);
}

/** OAuth callbacks and email links share the same PKCE code exchange. */
export const completeOAuthLink = completeEmailLink;
