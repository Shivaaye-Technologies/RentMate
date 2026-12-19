import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import type { AppConfig } from "../config.js";
import { SECRET_KEYS } from "../config.js";
import { buildRegistry } from "../live/providers.js";
import { SupabaseIntegrationStore } from "../live/store.js";
import { drainKicks } from "../live/webhook.js";
import { SupabasePayoutStore } from "../payouts/store.js";
import { processPayouts, SandboxPayoutProvider } from "../payouts/worker.js";
import { SupabaseBookingJobs } from "./bookingExpiry.js";

/**
 * Background jobs, runnable from the API process or from the standalone worker (src/worker.ts), which a scheduler such
 * as a Render cron job or background worker starts. Every job is a guarded database function (or the payout worker
 * built on them) that locks its own rows and posts money through idempotent ledger keys, so a job run twice, in two
 * processes at once, or retried after a timeout never refunds, settles or pays twice. On top of that the runner:
 *   - takes a per-job lease in the database (public.jobs_claim) so two runners do not run the same job at once;
 *   - retries a failed job a few times with backoff, then gives up until the next run;
 *   - records each run (public.jobs_finish): last success, last error and consecutive failures, which admins see
 *     through public.admin_job_health;
 *   - reports a job that still fails to error monitoring (when configured).
 * Errors are reduced to a short message with secrets and personal data removed before they are logged, stored or
 * reported.
 */

export interface Job {
  /** Lower-case name used for the lease and heartbeat (^[a-z][a-z0-9_]{2,39}$). */
  readonly name: string;
  /** Runs once; returns how many items it processed. Throws on failure. */
  run(): Promise<number>;
  /**
   * False for very frequent jobs (every few seconds): no lease, and a heartbeat at most once a minute instead of on
   * every run.
   */
  readonly lease?: boolean;
  /** How long one run may take before it counts as failed (default 45 s). */
  readonly timeoutMs?: number;
}

export interface JobLeases {
  claim(job: string, holder: string, leaseSeconds: number): Promise<boolean>;
  /** False when the lease was no longer this holder's (it expired and another runner took it). */
  finish(job: string, holder: string, ok: boolean, processed: number, error?: string): Promise<boolean>;
}

export interface RunOptions {
  holder: string;
  leases?: JobLeases | null;
  /** Extra attempts after a failure (default 2). */
  retries?: number;
  /** Wait before the first retry; doubles each time (default 1 s). */
  backoffMs?: number;
  leaseSeconds?: number;
  log?: (message: string) => void;
  /** Failure lines (default console.error). */
  logError?: (message: string) => void;
  /**
   * Error monitoring, for a job that failed every attempt. Called when a job starts failing, then at most once every
   * reportEveryMs while it keeps failing (so an outage does not flood the monitor).
   */
  report?: (error: unknown, context: { job: string; attempts: number }) => void;
  reportEveryMs?: number;
  /** Default deadline per run (45 s); a job's own timeoutMs wins. */
  timeoutMs?: number;
  sleep?: (ms: number) => Promise<void>;
  now?: () => number;
}

interface JobState {
  failing: boolean;
  lastReportAt: number;
  lastBeatAt: number;
  leaseWarned: boolean;
  /** A run that passed its deadline but has not settled yet: no new run of this job starts until it does. */
  inFlight: Promise<void> | null;
  stuckWarned: boolean;
}
/** Per-runner memory (keyed by the options object): failing streaks, last report, last heartbeat. */
const runnerState = new WeakMap<RunOptions, Map<string, JobState>>();
function stateFor(opts: RunOptions, job: string): JobState {
  let jobs = runnerState.get(opts);
  if (!jobs) runnerState.set(opts, (jobs = new Map()));
  let st = jobs.get(job);
  if (!st)
    jobs.set(
      job,
      (st = {
        failing: false,
        lastReportAt: 0,
        lastBeatAt: 0,
        leaseWarned: false,
        inFlight: null,
        stuckWarned: false,
      }),
    );
  return st;
}

/** A lease or heartbeat call that hangs must not hold up the jobs. */
const LEASE_CALL_MS = 10_000;

class JobTimeout extends Error {
  constructor(ms: number) {
    super(`did not finish within ${Math.round(ms / 1000)} s`);
    this.name = "JobTimeout";
  }
}

function withDeadline<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const deadline = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new JobTimeout(ms)), ms);
    (timer as { unref?: () => void }).unref?.();
  });
  return Promise.race([p, deadline]).finally(() => clearTimeout(timer));
}

export interface JobOutcome {
  job: string;
  status: "ok" | "failed" | "skipped";
  processed: number;
  attempts: number;
  error?: string;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

/**
 * A job error as it may be logged, stored in the heartbeat table or sent to monitoring: at most 300 characters, with
 * configured secret values, bearer tokens, JWTs, long hex or base64 strings, email addresses and phone numbers removed.
 */
export function safeErrorMessage(err: unknown, secrets: readonly string[] = []): string {
  let m = err instanceof Error ? err.message : typeof err === "string" ? err : "Unknown error";
  for (const s of secrets) if (s && s.length >= 8) m = m.split(s).join("[redacted]");
  m = m
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, "Bearer [redacted]")
    .replace(/eyJ[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+/g, "[jwt]")
    .replace(/[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}/g, "[email]")
    .replace(/\+?\d[\d\s().-]{8,}\d/g, "[number]")
    .replace(/\b[A-Fa-f0-9]{24,}\b/g, "[hex]")
    .replace(/\b[A-Za-z0-9+/_-]{32,}={0,2}/g, "[token]");
  m = m.replace(/\s+/g, " ").trim() || "Unknown error";
  return m.length > 300 ? `${m.slice(0, 297)}...` : m;
}

/** Secret values from the configuration, for safeErrorMessage. */
export function configSecrets(config: AppConfig): string[] {
  return SECRET_KEYS.map((k) => config[k]).filter((v): v is string => typeof v === "string" && v.length > 0);
}

/** Runs one job under its lease with retries and a deadline, and records the outcome. Never throws. */
export async function runJob(
  job: Job,
  opts: RunOptions,
  secrets: readonly string[] = [],
): Promise<JobOutcome> {
  const log = opts.log ?? ((m: string) => console.log(m));
  const logError = opts.logError ?? ((m: string) => console.error(m));
  const sleep = opts.sleep ?? defaultSleep;
  const now = opts.now ?? (() => Date.now());
  const retries = Math.max(0, opts.retries ?? 2);
  const timeoutMs = job.timeoutMs ?? opts.timeoutMs ?? 45_000;
  const st = stateFor(opts, job.name);
  // A run that timed out may still be working: never start a second one beside it in this process.
  if (st.inFlight) {
    if (!st.stuckWarned) {
      st.stuckWarned = true;
      logError(`[jobs] ${job.name}: the previous run is still going after its deadline; skipping`);
    }
    return { job: job.name, status: "skipped", processed: 0, attempts: 0 };
  }
  let useLease = Boolean(job.lease !== false && opts.leases);
  // Frequent jobs: no lease, but a heartbeat at most once a minute so admins can see them.
  const beat = Boolean(job.lease === false && opts.leases && now() - st.lastBeatAt >= 60_000);
  if (useLease || beat) {
    try {
      const taken = await withDeadline(
        opts.leases!.claim(job.name, opts.holder, useLease ? (opts.leaseSeconds ?? 300) : 10),
        LEASE_CALL_MS,
      );
      if (!taken && useLease) return { job: job.name, status: "skipped", processed: 0, attempts: 0 };
      if (!taken) useLease = false;
      else if (beat) useLease = true;
      st.leaseWarned = false;
    } catch (err) {
      // The jobs are safe without a lease (their own row locks); a heartbeat outage must not stop refunds.
      useLease = false;
      if (!st.leaseWarned) {
        st.leaseWarned = true;
        logError(
          `[jobs] ${job.name}: lease unavailable (${safeErrorMessage(err, secrets)}); running without it`,
        );
      }
    }
  }
  if (beat) st.lastBeatAt = now();
  let attempts = 0;
  let lastError: unknown;
  let lastRun: Promise<number> | null = null;
  for (;;) {
    attempts++;
    try {
      const run = job.run();
      lastRun = run;
      const processed = await withDeadline(run, timeoutMs);
      if (processed > 0) log(`[jobs] ${job.name}: processed ${processed}`);
      if (useLease) await finishQuietly(opts, job.name, true, processed, undefined, logError, secrets);
      st.failing = false;
      return { job: job.name, status: "ok", processed, attempts };
    } catch (err) {
      lastError = err;
      // A run that timed out may still be working: never start a second one beside it.
      if (err instanceof JobTimeout || attempts > retries) break;
      await sleep((opts.backoffMs ?? 1000) * 2 ** (attempts - 1));
    }
  }
  const error = safeErrorMessage(lastError, secrets);
  logError(`[jobs] ${job.name} failed after ${attempts} attempt(s): ${error}`);
  if (lastError instanceof JobTimeout && lastRun) {
    // Keep the lease (other runners stay out) until the timed-out run really ends, then record how it ended. If it
    // never ends, the lease simply expires.
    const holdLease = useLease;
    st.inFlight = lastRun
      .then(
        (processed) =>
          holdLease
            ? finishQuietly(opts, job.name, true, processed, undefined, logError, secrets)
            : undefined,
        (err) =>
          holdLease
            ? finishQuietly(opts, job.name, false, 0, safeErrorMessage(err, secrets), logError, secrets)
            : undefined,
      )
      .finally(() => {
        st.inFlight = null;
        st.stuckWarned = false;
      });
  } else if (useLease) await finishQuietly(opts, job.name, false, 0, error, logError, secrets);
  if (!st.failing || now() - st.lastReportAt >= (opts.reportEveryMs ?? 15 * 60_000)) {
    st.lastReportAt = now();
    try {
      opts.report?.(new Error(`${job.name}: ${error}`), { job: job.name, attempts });
    } catch {
      // Monitoring must never break the jobs.
    }
  }
  st.failing = true;
  return { job: job.name, status: "failed", processed: 0, attempts, error };
}

async function finishQuietly(
  opts: RunOptions,
  job: string,
  ok: boolean,
  processed: number,
  error: string | undefined,
  log: (m: string) => void,
  secrets: readonly string[],
) {
  try {
    const recorded = await withDeadline(
      opts.leases!.finish(job, opts.holder, ok, processed, error),
      LEASE_CALL_MS,
    );
    if (!recorded) log(`[jobs] ${job}: the lease had expired, so this run was not recorded`);
  } catch (err) {
    log(`[jobs] ${job}: could not record the run (${safeErrorMessage(err, secrets)})`);
  }
}

/** Runs the jobs one after another, in order. */
export async function runJobsOnce(
  jobs: readonly Job[],
  opts: RunOptions,
  secrets: readonly string[] = [],
): Promise<JobOutcome[]> {
  const outcomes: JobOutcome[] = [];
  for (const job of jobs) outcomes.push(await runJob(job, opts, secrets));
  return outcomes;
}

/** Runs a group of jobs on a timer; a group never overlaps itself. */
export function startJobLoop(
  jobs: readonly Job[],
  everyMs: number,
  opts: RunOptions,
  secrets: readonly string[] = [],
): { tick: () => Promise<JobOutcome[]>; stop: () => void; idle: () => Promise<void> } {
  let running: Promise<JobOutcome[]> | null = null;
  const tick = () => {
    if (!running) running = runJobsOnce(jobs, opts, secrets).finally(() => (running = null));
    return running;
  };
  const timer = setInterval(() => void tick(), everyMs);
  timer.unref();
  return {
    tick,
    stop: () => clearInterval(timer),
    /** Resolves when no run is in progress (for a clean stop). */
    idle: async () => {
      if (running) await running.catch(() => undefined);
    },
  };
}

export class SupabaseJobLeases implements JobLeases {
  private readonly db: SupabaseClient;
  constructor(
    url: string,
    publishableKey: string,
    private readonly secret: string,
  ) {
    this.db = createClient(url, publishableKey, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  async claim(job: string, holder: string, leaseSeconds: number): Promise<boolean> {
    const { data, error } = await this.db.rpc("jobs_claim", {
      p_secret: this.secret,
      p_job: job,
      p_holder: holder,
      p_lease_seconds: leaseSeconds,
    });
    if (error) throw new Error(error.message);
    return data === true;
  }
  async finish(
    job: string,
    holder: string,
    ok: boolean,
    processed: number,
    error?: string,
  ): Promise<boolean> {
    const { data, error: e } = await this.db.rpc("jobs_finish", {
      p_secret: this.secret,
      p_job: job,
      p_holder: holder,
      p_ok: ok,
      p_processed: processed,
      p_error: error ?? null,
    });
    if (e) throw new Error(e.message);
    return data === true;
  }
}

export interface JobGroups {
  /** Every minute: booking expiry, map-coordinate purge, no-show refunds, settlement, payouts. */
  minute: Job[];
  /** Every few seconds: removing blocked or removed people from LiveKit rooms. */
  frequent: Job[];
  leases: JobLeases | null;
}

/** The jobs this configuration can run (each only when its database capability is configured). */
export function buildJobs(config: AppConfig): JobGroups {
  const url = config.SUPABASE_URL;
  const key = config.SUPABASE_ANON_KEY;
  const groups: JobGroups = { minute: [], frequent: [], leases: null };
  if (!url || !key) return groups;
  if (config.JOB_RUNNER_DB_SECRET)
    groups.leases = new SupabaseJobLeases(url, key, config.JOB_RUNNER_DB_SECRET);
  if (config.BOOKING_JOBS_DB_SECRET) {
    const b = new SupabaseBookingJobs(url, key, config.BOOKING_JOBS_DB_SECRET);
    groups.minute.push(
      { name: "booking_expire", run: () => b.expire(500) },
      { name: "booking_purge_places", run: () => b.purgePlaceCoordinates() },
      { name: "booking_no_show", run: () => b.noShow(200) },
      {
        name: "booking_settle",
        run: async () => {
          const s = await b.settle(200);
          return s.completed + s.heldForReview;
        },
      },
    );
  }
  if (config.PAYOUTS_DB_SECRET && config.PAYOUT_PROVIDER === "sandbox") {
    const store = new SupabasePayoutStore(url, key, config.PAYOUTS_DB_SECRET);
    const provider = new SandboxPayoutProvider();
    groups.minute.push({
      name: "payouts",
      run: async () => (await processPayouts(store, provider)).claimed,
    });
  }
  const providers = buildRegistry(config);
  if (config.LIVE_WEBHOOK_DB_SECRET && providers.get("livekit")?.configured) {
    const integration = new SupabaseIntegrationStore(url, key, config.LIVE_WEBHOOK_DB_SECRET);
    groups.frequent.push({
      name: "livekit_room_removal",
      lease: false,
      run: () => drainKicks(providers, integration),
    });
  }
  return groups;
}
