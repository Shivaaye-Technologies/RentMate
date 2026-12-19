import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import express, { Router, type Request, type Response } from "express";

/**
 * Supabase Auth's Send SMS hook: every phone-verification code Supabase Auth generates is handed to this endpoint, which
 * decides whether to send it and sends it through a provider-independent SmsSender. Supabase Auth keeps generating,
 * expiring and single-using the codes (verifyOtp type 'phone_change'); this endpoint adds:
 *   - the hook signature (Standard Webhooks: HMAC-SHA256 over "id.timestamp.body", 5-minute timestamp tolerance);
 *   - one SMS per delivery: a replayed or retried webhook id is answered without sending again;
 *   - Indian mobile numbers only, and per-account, per-number and platform limits (public.sms_hook_admit, migration
 *     20261218120000), kept in the database so they hold across restarts and instances;
 *   - no provider chosen in this build: without an SmsSender every code is refused with "SMS is not set up yet".
 * Only phone-change codes are sent (both apps verify a number with updateUser({ phone }) then verifyOtp type
 * 'phone_change'); anything else, such as a phone sign-in code, is refused. The code and the number are never logged.
 * Answers follow Supabase's hook format: 200 {} to send; a refusal is also HTTP 200 with
 * {"error": {"http_code", "message"}} in the body (Supabase passes that message on to the app, and never retries it);
 * a bad signature is 401.
 */

export interface SmsSender {
  readonly name: string;
  /** Sends one text message. Must throw on failure. */
  send(message: { to: string; text: string }): Promise<void>;
}

export type SmsVerdict = "send" | "duplicate" | "not_allowed" | "user_limit" | "phone_limit" | "global_limit";

export interface SmsGate {
  /** userId is always a validated account id: the per-account limits are never skipped. */
  admit(webhookId: string, userId: string, phone: string): Promise<SmsVerdict>;
}

export interface SmsHookDeps {
  /** The hook secret from the Supabase dashboard: "v1,whsec_<base64>". */
  secret: string;
  gate: SmsGate;
  /** Null until an SMS provider is chosen and approved (TRAI DLT registration in India). */
  sender: SmsSender | null;
  /** Message text with {code}; must match the DLT-registered template once one exists. */
  template?: string;
  now?: () => number;
  log?: (message: string) => void;
}

export const DEFAULT_SMS_TEMPLATE =
  "{code} is your RentMate verification code. It expires in 5 minutes. Do not share it.";
const TOLERANCE_SECONDS = 300;

/** Standard Webhooks verification. True only for a valid signature on a fresh timestamp. */
export function verifyStandardWebhook(
  secret: string,
  headers: { id?: string; timestamp?: string; signature?: string },
  rawBody: Buffer,
  nowSeconds: number,
): boolean {
  const { id, timestamp, signature } = headers;
  if (!id || !timestamp || !signature || !/^\d{1,12}$/.test(timestamp)) return false;
  if (Math.abs(nowSeconds - Number(timestamp)) > TOLERANCE_SECONDS) return false;
  const key = Buffer.from(secret.replace(/^v1,/, "").replace(/^whsec_/, ""), "base64");
  if (key.length < 16) return false;
  const expected = createHmac("sha256", key).update(`${id}.${timestamp}.`).update(rawBody).digest();
  for (const part of signature.split(" ")) {
    const [version, sig] = part.split(",");
    if (version !== "v1" || !sig) continue;
    const given = Buffer.from(sig, "base64");
    if (given.length === expected.length && timingSafeEqual(given, expected)) return true;
  }
  return false;
}

/** "+91XXXXXXXXXX" from the hook's phone field (Supabase stores numbers without the "+"). */
export function hookPhone(raw: unknown): string | null {
  // Exactly an international number: an optional "+" and 8-15 ASCII digits, nothing else (no spaces, dashes,
  // prefixes or extensions), so "the same number" means the same string.
  if (typeof raw !== "string" || !/^\+?[0-9]{8,15}$/.test(raw)) return null;
  return raw.startsWith("+") ? raw : `+${raw}`;
}

/** A plain JSON object (not null, an array or a primitive). */
const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An account id as Supabase Auth issues it: a canonical UUID (8-4-4-4-12 hex digits), nothing else. */
const ACCOUNT_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** A refusal Supabase Auth passes on to the app as http_code + message: HTTP 200, so it is neither hidden nor retried. */
function refuse(res: Response, code: number, message: string) {
  res
    .status(200)
    .type("application/json")
    .json({ error: { http_code: code, message } });
}

export function smsHookRouter(deps: SmsHookDeps): Router {
  const r = Router();
  const logTo = deps.log ?? ((m: string) => console.log(m));
  // Logging must never be what takes the API down.
  const log = (m: string) => {
    try {
      logTo(m);
    } catch {
      /* ignore */
    }
  };
  const now = deps.now ?? (() => Date.now());
  const template = deps.template ?? DEFAULT_SMS_TEMPLATE;
  r.post("/", express.raw({ type: () => true, limit: "32kb" }), async (req: Request, res: Response) => {
    // Nothing in a request may take the API down: an unexpected error becomes a generic refusal, logged without the
    // payload, the secret or the error text (which could quote either).
    try {
      await handle(req, res);
    } catch {
      log("[api] sms hook: unexpected error; code not sent");
      try {
        if (!res.headersSent) refuse(res, 500, "Couldn't send the code right now. Try again in a minute.");
      } catch {
        /* the connection is gone; nothing more to do */
      }
    }
  });
  async function handle(req: Request, res: Response) {
    const raw = Buffer.isBuffer(req.body) ? req.body : Buffer.alloc(0);
    const webhookId = req.header("webhook-id") ?? "";
    const ok = verifyStandardWebhook(
      deps.secret,
      {
        id: webhookId,
        timestamp: req.header("webhook-timestamp"),
        signature: req.header("webhook-signature"),
      },
      raw,
      Math.floor(now() / 1000),
    );
    if (!ok) {
      res
        .status(401)
        .type("application/json")
        .json({ error: { http_code: 401, message: "Invalid hook signature." } });
      return;
    }
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw.toString("utf8"));
    } catch {
      return refuse(res, 400, "Invalid hook payload.");
    }
    // A signed body must still be the hook's shape: an object holding a user object and an sms object. A signed
    // null, array, number or string is refused, never dereferenced.
    if (!isObject(parsed) || !isObject(parsed.user) || !isObject(parsed.sms))
      return refuse(res, 400, "Invalid hook payload.");
    const payload = { user: parsed.user, sms: parsed.sms };
    const otp = payload.sms.otp;
    if (typeof otp !== "string" || !/^\d{4,10}$/.test(otp)) return refuse(res, 400, "Invalid hook payload.");
    // The account id decides the per-account limits, so it must be a real account id. A missing or malformed id is
    // refused here, before the limits are consulted: it can never be passed on as "no account" and skip them.
    const userId =
      typeof payload.user.id === "string" && ACCOUNT_ID.test(payload.user.id) ? payload.user.id : null;
    if (!userId) return refuse(res, 400, "Invalid hook payload.");
    // Only a pending phone change gets a code. Supabase Auth puts the destination in sms.phone; for a phone change it
    // is the pending new number (user.new_phone). Anything else (phone sign-in, sign-up confirmation,
    // reauthentication, MFA, or a code whose destination is not exactly the pending number) is refused, so it cannot
    // spend the limits or reach a number nobody asked to verify. The code is sent to sms.phone, never to a number
    // taken from elsewhere in the payload.
    const smsType = payload.sms.sms_type;
    const phone = hookPhone(payload.sms.phone);
    const pending = hookPhone(payload.user.new_phone);
    const confirmed = hookPhone(payload.user.phone);
    if (
      (smsType !== undefined && smsType !== null && smsType !== "" && smsType !== "phone_change") ||
      !phone ||
      !pending ||
      phone !== pending ||
      phone === confirmed
    )
      return refuse(res, 400, "Codes are only sent to confirm a new phone number.");
    // Without a provider nothing can be sent: refuse before the limits, so no quota is spent.
    if (!deps.sender) return refuse(res, 503, "SMS verification isn't switched on for RentMate yet.");
    let verdict: SmsVerdict;
    try {
      verdict = await deps.gate.admit(webhookId.slice(0, 120), userId, phone);
    } catch {
      log("[api] sms hook: the limits check failed; code not sent");
      return refuse(res, 503, "Couldn't send the code right now. Try again in a minute.");
    }
    if (verdict === "duplicate") {
      res.status(200).type("application/json").json({});
      return;
    }
    if (verdict === "not_allowed")
      return refuse(res, 400, "Codes can only be sent to Indian mobile numbers.");
    if (verdict !== "send") {
      log(`[api] sms hook: refused (${verdict})`);
      return refuse(res, 429, "Too many codes requested. Wait a while and try again.");
    }
    try {
      await deps.sender.send({ to: phone, text: template.split("{code}").join(otp) });
    } catch {
      log(`[api] sms hook: the ${deps.sender.name} provider failed; code not delivered`);
      return refuse(res, 503, "Couldn't send the code right now. Try again in a minute.");
    }
    res.status(200).type("application/json").json({});
  }
  return r;
}

export class SupabaseSmsGate implements SmsGate {
  private readonly db: SupabaseClient;
  constructor(
    url: string,
    publishableKey: string,
    private readonly secret: string,
  ) {
    this.db = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async admit(webhookId: string, userId: string, phone: string): Promise<SmsVerdict> {
    const { data, error } = await this.db.rpc("sms_hook_admit", {
      p_secret: this.secret,
      p_webhook_id: webhookId,
      p_user: userId,
      p_phone: phone,
    });
    if (error) throw new Error(error.message);
    const v = String(data);
    if (!["send", "duplicate", "not_allowed", "user_limit", "phone_limit", "global_limit"].includes(v))
      throw new Error("Unexpected verdict");
    return v as SmsVerdict;
  }
}
