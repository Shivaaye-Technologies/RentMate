import { z } from "zod";

const EnvSchema = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
  PORT: z.coerce.number().int().positive().default(4000),
  CORS_ORIGINS: z
    .string()
    .default("http://localhost:5173")
    .transform((s) =>
      s
        .split(",")
        .map((o) => o.trim())
        .filter(Boolean),
    ),
  SUPABASE_URL: z.string().url().optional(),
  SUPABASE_ANON_KEY: z.string().min(1).optional(),
  /**
   * Proxy hops in front of the API (Render adds one). Lets rate limiting see each
   * visitor's own address instead of putting everyone in one shared bucket.
   * Defaults to 1 in production and 0 elsewhere.
   */
  TRUST_PROXY: z.coerce.number().int().min(0).max(5).optional(),
  /** LiveKit (SOULMATE LIVE). The URL is public; the key and secret stay on the server. */
  LIVEKIT_URL: z
    .string()
    .regex(/^(wss|https):\/\/\S+$/, "must start with wss:// or https://")
    .optional(),
  LIVEKIT_API_KEY: z.string().min(1).optional(),
  /**
   * Signs every LiveKit token, and every member receives a token, so a guessable secret could be recovered offline and
   * used to forge admin tokens. LiveKit generates 43-character secrets; require 32+ characters, no whitespace and at
   * least 12 distinct characters. Messages never include the value.
   */
  LIVEKIT_API_SECRET: z
    .string()
    .min(32, "must be at least 32 characters (use the secret LiveKit generated)")
    .refine((s) => !/\s/.test(s), "must not contain whitespace")
    .refine((s) => new Set(s).size >= 12, "is too repetitive to be a generated secret")
    .optional(),
  /**
   * Secret the API presents to the database for LiveKit webhooks and the room-removal queue. Must match the value
   * stored with private.set_integration_secret('livekit_webhook', ...). Without it the webhook route returns 503.
   */
  LIVE_WEBHOOK_DB_SECRET: z.string().min(32).optional(),
  /**
   * Header a trusted CDN/proxy sets with the visitor's country (e.g. cf-ipcountry).
   * Without it every viewer's country is unknown and country-limited content stays hidden.
   */
  LIVE_COUNTRY_HEADER: z
    .string()
    .regex(/^[a-z0-9-]{2,40}$/, "must be a lower-case header name")
    .optional(),
  /**
   * Google Play Billing (sandbox first; docs/PLAY_BILLING_IMPLEMENTATION.md). All four are needed or the billing routes
   * answer 503. The service-account JSON and the two secrets never leave the server.
   */
  GOOGLE_PLAY_PACKAGE_NAME: z
    .string()
    .regex(/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/, "must be an Android package name")
    .optional(),
  GOOGLE_PLAY_SERVICE_ACCOUNT_JSON: z.string().min(1).optional(),
  /** Must match private.set_integration_secret('play_billing', ...). */
  BILLING_DB_SECRET: z.string().min(32).optional(),
  /** Token in the Pub/Sub push endpoint URL (?token=...) for Real-time Developer Notifications. */
  GOOGLE_PLAY_RTDN_TOKEN: z
    .string()
    .min(32)
    .regex(/^[A-Za-z0-9_-]+$/, "must be URL-safe (letters, digits, - and _)")
    .optional(),
  /**
   * Lets the server expire unanswered booking requests every minute (refunding their token holds). Must match
   * private.set_integration_secret('booking_jobs', ...). Without it nothing runs and members' own visits still
   * expire their bookings.
   */
  BOOKING_JOBS_DB_SECRET: z.string().min(32).optional(),
  /**
   * Background job leases and heartbeats (public.jobs_claim / jobs_finish, admins see public.admin_job_health). Must
   * match private.set_integration_secret('job_runner', ...). Optional: without it the jobs still run, with no lease
   * or heartbeat.
   */
  JOB_RUNNER_DB_SECRET: z.string().min(32).optional(),
  /**
   * Where the background jobs run (docs/BACKGROUND_JOBS.md). "true" (default): all of them in the API process.
   * "frequent": only LiveKit room removal (every 3 s) in the API; a scheduled worker (npm run worker:once) runs the
   * money jobs. "false": none in the API; an always-on worker (npm run worker) runs all of them.
   */
  IN_PROCESS_JOBS: z.enum(["true", "frequent", "false"]).default("true"),
  /**
   * Phone codes: Supabase Auth's Send SMS hook secret ("v1,whsec_..." from the dashboard) and the database secret for
   * public.sms_hook_admit (private.set_integration_secret('sms_hook', ...)). No SMS provider exists in this build, so
   * even when both are set every code is refused with "SMS verification isn't switched on" (docs/PHONE_VERIFICATION.md).
   */
  SMS_HOOK_SECRET: z
    .string()
    .regex(/^(v1,)?whsec_[A-Za-z0-9+/=]{24,}$/, 'must be the Supabase hook secret ("v1,whsec_...")')
    .optional(),
  SMS_HOOK_DB_SECRET: z.string().min(32).optional(),
  /** The message text with {code}; must match the TRAI DLT-registered template once one exists. */
  SMS_TEMPLATE: z
    .string()
    .max(160)
    .refine((t) => t.includes("{code}"), "must contain {code}")
    .optional(),
  /**
   * Google Maps Platform server key (Places API (New) and Routes API only; restrict it to those APIs). Never sent to
   * browsers: the web app uses its own referrer-restricted Maps JavaScript key. Without it the place routes answer 503.
   */
  GOOGLE_MAPS_SERVER_KEY: z.string().min(30).regex(/^\S+$/, "must not contain whitespace").optional(),
  /** Must match private.set_integration_secret('places', ...). Without it booking places cannot be saved. */
  PLACES_DB_SECRET: z.string().min(32).optional(),
  /**
   * Identity verification (selfie/liveness and government ID through a vendor adapter). The adapter signs each result
   * with VERIFICATION_WEBHOOK_SECRET; the API presents VERIFICATION_DB_SECRET (must match
   * private.set_integration_secret('verification', ...)) to the database. Without both the webhook answers 503.
   */
  VERIFICATION_WEBHOOK_SECRET: z.string().min(32).regex(/^\S+$/, "must not contain whitespace").optional(),
  VERIFICATION_DB_SECRET: z.string().min(32).optional(),
  /**
   * Companion withdrawals. PAYOUT_PROVIDER can only be "sandbox" in this build (no money moves; live payouts are
   * locked off in the database). PAYOUTS_DB_SECRET must match private.set_integration_secret('payouts', ...);
   * PAYOUT_WEBHOOK_SECRET is shared with the provider adapter. Without the provider and DB secret the worker does not
   * run; without the webhook secret the webhook answers 503.
   */
  PAYOUT_PROVIDER: z.enum(["sandbox"]).optional(),
  PAYOUTS_DB_SECRET: z.string().min(32).optional(),
  PAYOUT_WEBHOOK_SECRET: z.string().min(32).regex(/^\S+$/, "must not contain whitespace").optional(),
  /**
   * Web token purchases through Razorpay, TEST MODE ONLY: the key id must be a test key (rzp_test_...), and the
   * database keeps live payments locked off. PAYMENTS_DB_SECRET must match
   * private.set_integration_secret('payments', ...). All four are needed or the payment routes answer 503.
   */
  RAZORPAY_KEY_ID: z
    .string()
    .regex(
      /^rzp_test_[A-Za-z0-9]+$/,
      "must be a Razorpay TEST key id (rzp_test_...); live keys are not allowed",
    )
    .optional(),
  RAZORPAY_KEY_SECRET: z.string().min(16).regex(/^\S+$/, "must not contain whitespace").optional(),
  RAZORPAY_WEBHOOK_SECRET: z.string().min(16).regex(/^\S+$/, "must not contain whitespace").optional(),
  PAYMENTS_DB_SECRET: z.string().min(32).optional(),
});

export type AppConfig = z.infer<typeof EnvSchema>;

/** Settings whose values must never appear in logs, error reports or serialised output. */
export const SECRET_KEYS = [
  "SUPABASE_ANON_KEY",
  "LIVEKIT_API_SECRET",
  "LIVE_WEBHOOK_DB_SECRET",
  "GOOGLE_PLAY_SERVICE_ACCOUNT_JSON",
  "BILLING_DB_SECRET",
  "GOOGLE_PLAY_RTDN_TOKEN",
  "BOOKING_JOBS_DB_SECRET",
  "JOB_RUNNER_DB_SECRET",
  "SMS_HOOK_SECRET",
  "SMS_HOOK_DB_SECRET",
  "GOOGLE_MAPS_SERVER_KEY",
  "PLACES_DB_SECRET",
  "VERIFICATION_WEBHOOK_SECRET",
  "VERIFICATION_DB_SECRET",
  "PAYOUTS_DB_SECRET",
  "PAYOUT_WEBHOOK_SECRET",
  "RAZORPAY_KEY_SECRET",
  "RAZORPAY_WEBHOOK_SECRET",
  "PAYMENTS_DB_SECRET",
] as const;

/**
 * Makes the config safe to log by accident: `JSON.stringify(config)`, `console.log(config)` and `util.inspect` all
 * show "[redacted]" for secret settings. Property access (config.LIVEKIT_API_SECRET) is unchanged.
 */
function redactWhenPrinted(config: AppConfig): AppConfig {
  const printable = () =>
    Object.fromEntries(
      Object.entries(config).map(([k, v]) => [
        k,
        (SECRET_KEYS as readonly string[]).includes(k) && v !== undefined ? "[redacted]" : v,
      ]),
    );
  Object.defineProperty(config, "toJSON", { value: printable, enumerable: false });
  Object.defineProperty(config, Symbol.for("nodejs.util.inspect.custom"), {
    value: printable,
    enumerable: false,
  });
  return config;
}

/**
 * Parses and validates environment variables. Throws with a readable list of
 * problems instead of starting the server with a broken configuration.
 * Secret values are never included in the error message.
 */
export function loadConfig(env: NodeJS.ProcessEnv = process.env): AppConfig {
  const parsed = EnvSchema.safeParse(env);
  if (!parsed.success) {
    const problems = parsed.error.issues.map((i) => `${i.path.join(".")}: ${i.message}`);
    throw new Error(`Invalid environment configuration:\n- ${problems.join("\n- ")}`);
  }
  const config = parsed.data;
  if (config.NODE_ENV === "production" && (!config.SUPABASE_URL || !config.SUPABASE_ANON_KEY)) {
    throw new Error(
      "Invalid environment configuration:\n- SUPABASE_URL and SUPABASE_ANON_KEY are required in production",
    );
  }
  return redactWhenPrinted(config);
}
