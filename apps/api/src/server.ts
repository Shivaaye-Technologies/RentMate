import { GoogleMapsClient } from "./places/google.js";
import { SupabaseBookingPlaceStore } from "./places/store.js";
import type { Request } from "express";
import { createApp, type ProfileStore } from "./app.js";
import { supabaseVerifier } from "./auth.js";
import { loadConfig } from "./config.js";
import { MemoryProfileStore } from "./store.js";
import { SupabaseProfileStore } from "./supabaseStore.js";
import { SupabaseAccountDeleter } from "./account.js";
import { buildRegistry } from "./live/providers.js";
import { SupabaseIntegrationStore, SupabaseLiveStore } from "./live/store.js";
import { GooglePlayClient, parseServiceAccount } from "./billing/googlePlay.js";
import { SupabaseBillingStore } from "./billing/store.js";
import { SupabasePushDeviceStore } from "./push/store.js";
import { SupabaseVerificationStore } from "./verification/store.js";
import { SupabasePayoutStore } from "./payouts/store.js";
import { RazorpayClient } from "./payments/razorpay.js";
import { SupabaseMemberPaymentStore, SupabaseSystemPaymentStore } from "./payments/store.js";
import { buildJobs, configSecrets, startJobLoop } from "./jobs/runner.js";
import { monitoringFromEnv } from "./monitoring.js";
import { SupabaseSmsGate } from "./sms/hook.js";
import { hostname } from "node:os";

const config = loadConfig();
// Error monitoring: off unless MONITORING_INGEST_URL is set (docs/ERROR_MONITORING.md). Events are redacted.
const monitor = monitoringFromEnv(process.env, "api", fetch, configSecrets(config));
const { SUPABASE_URL, SUPABASE_ANON_KEY } = config;
const supabaseReady = Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);

const verifyToken = supabaseReady ? supabaseVerifier(SUPABASE_URL!, SUPABASE_ANON_KEY!) : null;

if (!supabaseReady) {
  console.warn("[api] Supabase not configured; /api/v1 routes will return 503.");
}

// Development only: without Supabase every protected route returns 503 anyway,
// so this in-memory store is reachable only from tests or a patched local setup.
const memory = new MemoryProfileStore();

const storeFor = (req: Request): ProfileStore =>
  supabaseReady && req.accessToken
    ? new SupabaseProfileStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, req.accessToken)
    : memory;

// Voice and video calls over LiveKit: provider credentials come only from server environment variables.
const providers = buildRegistry(config);
const live = supabaseReady
  ? {
      providers,
      liveStoreFor: (req: Request) =>
        new SupabaseLiveStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, req.accessToken!),
    }
  : undefined;

// LiveKit webhooks and the room-removal queue: a narrow database capability, never a privileged key.
const integration =
  supabaseReady && config.LIVE_WEBHOOK_DB_SECRET
    ? new SupabaseIntegrationStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, config.LIVE_WEBHOOK_DB_SECRET)
    : null;

const accountFor = supabaseReady
  ? (req: Request) => new SupabaseAccountDeleter(SUPABASE_URL!, SUPABASE_ANON_KEY!, req.accessToken!)
  : undefined;

// Google Play Billing: verified on the server with a service account; the database decides what is credited.
// Fails closed: any missing setting leaves the billing routes answering 503.
const billing =
  supabaseReady &&
  config.GOOGLE_PLAY_PACKAGE_NAME &&
  config.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON &&
  config.BILLING_DB_SECRET &&
  config.GOOGLE_PLAY_RTDN_TOKEN
    ? {
        play: new GooglePlayClient(
          config.GOOGLE_PLAY_PACKAGE_NAME,
          parseServiceAccount(config.GOOGLE_PLAY_SERVICE_ACCOUNT_JSON),
        ),
        store: new SupabaseBillingStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, config.BILLING_DB_SECRET),
        packageName: config.GOOGLE_PLAY_PACKAGE_NAME,
        rtdnToken: config.GOOGLE_PLAY_RTDN_TOKEN,
      }
    : null;

// Identity verification: results arrive signed from the vendor adapter. Fails closed (503) without both secrets.
const verification =
  supabaseReady && config.VERIFICATION_WEBHOOK_SECRET && config.VERIFICATION_DB_SECRET
    ? {
        webhookSecret: config.VERIFICATION_WEBHOOK_SECRET,
        store: new SupabaseVerificationStore(
          SUPABASE_URL!,
          SUPABASE_ANON_KEY!,
          config.VERIFICATION_DB_SECRET,
        ),
      }
    : null;

// Payouts: the database holds every rule; the only provider is the sandbox (no money moves).
const payoutStore =
  supabaseReady && config.PAYOUTS_DB_SECRET
    ? new SupabasePayoutStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, config.PAYOUTS_DB_SECRET)
    : null;
const payoutWebhook =
  payoutStore && config.PAYOUT_WEBHOOK_SECRET
    ? { webhookSecret: config.PAYOUT_WEBHOOK_SECRET, store: payoutStore }
    : null;

// Web token purchases: Razorpay TEST keys only (config refuses live keys); the database sets every amount.
const payments =
  supabaseReady &&
  config.RAZORPAY_KEY_ID &&
  config.RAZORPAY_KEY_SECRET &&
  config.RAZORPAY_WEBHOOK_SECRET &&
  config.PAYMENTS_DB_SECRET
    ? {
        razorpay: new RazorpayClient(config.RAZORPAY_KEY_ID, config.RAZORPAY_KEY_SECRET),
        keyId: config.RAZORPAY_KEY_ID,
        webhookSecret: config.RAZORPAY_WEBHOOK_SECRET,
        system: new SupabaseSystemPaymentStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, config.PAYMENTS_DB_SECRET),
        memberStoreFor: (req: Request) =>
          req.accessToken
            ? new SupabaseMemberPaymentStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, req.accessToken)
            : null,
      }
    : null;

// Phone codes: Supabase Auth's Send SMS hook. No SMS provider exists in this build (sender: null), so every code is
// refused until one is chosen, contracted and DLT-registered (docs/PHONE_VERIFICATION.md).
const smsHook =
  supabaseReady && config.SMS_HOOK_SECRET && config.SMS_HOOK_DB_SECRET
    ? {
        secret: config.SMS_HOOK_SECRET,
        gate: new SupabaseSmsGate(SUPABASE_URL!, SUPABASE_ANON_KEY!, config.SMS_HOOK_DB_SECRET),
        sender: null,
        ...(config.SMS_TEMPLATE ? { template: config.SMS_TEMPLATE } : {}),
      }
    : null;

const app = createApp({
  config,
  monitor,
  smsHook,
  verification,
  payoutWebhook,
  payments,
  verifyToken,
  storeFor,
  live,
  webhook: { providers, integration },
  accountFor,
  billing,
  pushStoreFor: (req) =>
    supabaseReady && req.accessToken
      ? new SupabasePushDeviceStore(SUPABASE_URL!, SUPABASE_ANON_KEY!, req.accessToken)
      : null,
  places: {
    maps: config.GOOGLE_MAPS_SERVER_KEY ? new GoogleMapsClient(config.GOOGLE_MAPS_SERVER_KEY) : null,
    storeFor: (req) =>
      supabaseReady && req.accessToken && config.PLACES_DB_SECRET
        ? new SupabaseBookingPlaceStore(
            SUPABASE_URL!,
            SUPABASE_ANON_KEY!,
            req.accessToken,
            config.PLACES_DB_SECRET,
          )
        : null,
  },
  readinessCheck: async () => {
    if (!SUPABASE_URL || !SUPABASE_ANON_KEY) return false;
    try {
      const response = await fetch(new URL("/auth/v1/health", SUPABASE_URL), {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
        signal: AbortSignal.timeout(3000),
      });
      return response.ok;
    } catch {
      return false;
    }
  },
});

// Background jobs (booking expiry, no-show refunds, settlement, map purge, payouts every minute; LiveKit room removal
// every 3 seconds). IN_PROCESS_JOBS=frequent leaves the money jobs to a scheduled worker and keeps room removal here;
// IN_PROCESS_JOBS=false leaves everything to an always-on worker (src/worker.ts, docs/BACKGROUND_JOBS.md), so a
// sleeping API never delays a refund or payout. Running both is safe: every job locks its own rows.
if (config.IN_PROCESS_JOBS !== "false") {
  const groups = buildJobs(config);
  const secrets = configSecrets(config);
  const opts = {
    holder: `api:${hostname()}:${process.pid}`.slice(0, 80),
    leases: groups.leases,
    log: (m: string) => console.log(m.replace("[jobs]", "[api]")),
    logError: (m: string) => console.error(m.replace("[jobs]", "[api]")),
    report: (err: unknown, ctx: { job: string; attempts: number }) =>
      monitor.captureException(err, { tags: { job: ctx.job }, extra: { attempts: ctx.attempts } }),
  };
  if (config.IN_PROCESS_JOBS === "true" && groups.minute.length)
    void startJobLoop(groups.minute, 60_000, opts, secrets).tick();
  if (groups.frequent.length)
    startJobLoop(groups.frequent, 3_000, { ...opts, retries: 0, timeoutMs: 10_000 }, secrets);
}

// Crashes are reported (redacted) before the process exits, as Node would exit by default; the platform restarts it.
// The full stack stays in the local log.
const crash = (kind: string, err: unknown) => {
  console.error(`[api] ${kind}:`, err instanceof Error ? (err.stack ?? err.message) : "non-error value");
  monitor.captureException(err, { tags: { kind } });
  void monitor.flush(2000).finally(() => process.exit(1));
};
process.on("unhandledRejection", (reason) => crash("unhandledRejection", reason));
process.on("uncaughtException", (err) => crash("uncaughtException", err));

const server = app.listen(config.PORT, () => {
  // Logs the port the socket actually bound, not values copied from the configuration.
  const address = server.address();
  console.log(`[api] listening on port ${typeof address === "object" && address ? address.port : "?"}`);
});
