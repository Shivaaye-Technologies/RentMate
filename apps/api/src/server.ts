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
import { drainKicks } from "./live/webhook.js";
import { GooglePlayClient, parseServiceAccount } from "./billing/googlePlay.js";
import { SupabaseBillingStore } from "./billing/store.js";
import { SupabasePushDeviceStore } from "./push/store.js";
import { SupabaseVerificationStore } from "./verification/store.js";
import { SupabasePayoutStore } from "./payouts/store.js";
import { SandboxPayoutProvider, startPayoutWorker } from "./payouts/worker.js";
import { RazorpayClient } from "./payments/razorpay.js";
import { SupabaseMemberPaymentStore, SupabaseSystemPaymentStore } from "./payments/store.js";
import { startBookingExpiry, SupabaseBookingJobs } from "./jobs/bookingExpiry.js";

const config = loadConfig();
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

// SOULMATE LIVE: provider credentials come only from server environment variables.
const providers = buildRegistry(config);
const live = supabaseReady
  ? {
      providers,
      countryHeader: config.LIVE_COUNTRY_HEADER ?? null,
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

const app = createApp({
  config,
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

// Remove blocked, suspended or removed people from rooms they are already in (every 3 seconds).
if (integration && providers.get("livekit")?.configured) {
  let running = false;
  setInterval(() => {
    if (running) return;
    running = true;
    drainKicks(providers, integration)
      .catch((err) => console.error("[api] room removal failed:", err instanceof Error ? err.message : err))
      .finally(() => {
        running = false;
      });
  }, 3000).unref();
}

// Booking jobs: stale requests expire (holds refunded); finished token bookings settle or go to moderator review.
if (supabaseReady && config.BOOKING_JOBS_DB_SECRET) {
  startBookingExpiry(
    new SupabaseBookingJobs(SUPABASE_URL!, SUPABASE_ANON_KEY!, config.BOOKING_JOBS_DB_SECRET),
  );
}

if (payoutStore && config.PAYOUT_PROVIDER === "sandbox") {
  startPayoutWorker(payoutStore, new SandboxPayoutProvider());
}

const server = app.listen(config.PORT, () => {
  // Logs the port the socket actually bound, not values copied from the configuration.
  const address = server.address();
  console.log(`[api] listening on port ${typeof address === "object" && address ? address.port : "?"}`);
});
