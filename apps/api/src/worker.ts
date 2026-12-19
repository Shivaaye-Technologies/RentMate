import { hostname } from "node:os";
import { pathToFileURL } from "node:url";
import { loadConfig } from "./config.js";
import { buildJobs, configSecrets, runJob, startJobLoop, type RunOptions } from "./jobs/runner.js";
import { monitoringFromEnv } from "./monitoring.js";

/**
 * Standalone background worker. Runs the same jobs as the API's in-process timers, without depending on the API
 * staying awake:
 *   node dist/worker.js --once   one pass of every job, then exit (exit code 1 if any job failed, or if the pass runs
 *                                past ONCE_DEADLINE_MS) — for a scheduler such as a Render cron job every minute; run
 *                                the API with IN_PROCESS_JOBS=frequent so LiveKit room removal (every 3 s) stays there;
 *   node dist/worker.js          keeps running: the money jobs every minute, LiveKit room removal every 3 seconds —
 *                                for an always-on background worker; run the API with IN_PROCESS_JOBS=false.
 * Running jobs in both places is still safe (every job locks its own rows). See docs/BACKGROUND_JOBS.md.
 */
export const ONCE_DEADLINE_MS = 50_000;
const STOP_WAIT_MS = 10_000;

export interface WorkerHooks {
  /** Resolves when the process is asked to stop (SIGTERM or SIGINT by default). */
  stopSignal?: Promise<void>;
  exit?: (code: number) => void;
}

export async function main(
  argv: string[] = process.argv.slice(2),
  env: NodeJS.ProcessEnv = process.env,
  hooks: WorkerHooks = {},
): Promise<number> {
  let config: ReturnType<typeof loadConfig>;
  try {
    config = loadConfig(env);
  } catch (err) {
    // A misconfigured worker must fail visibly (the message names the setting, never its value).
    console.error(
      "[worker] invalid configuration:",
      // loadConfig lists one "SETTING: problem" line per issue, never a value.
      err instanceof Error ? err.message.split("\n").slice(1).join("; ").trim() || err.message : "unknown",
    );
    return 1;
  }
  const secrets = configSecrets(config);
  const monitor = monitoringFromEnv(env, "worker", fetch, secrets);
  const groups = buildJobs(config);
  const opts: RunOptions = {
    holder: `worker:${hostname()}:${process.pid}`.slice(0, 80),
    leases: groups.leases,
    report: (err, ctx) =>
      monitor.captureException(err, { tags: { job: ctx.job }, extra: { attempts: ctx.attempts } }),
  };
  const frequentOpts: RunOptions = { ...opts, retries: 0, timeoutMs: 10_000 };
  const all = [...groups.minute, ...groups.frequent];
  if (all.length === 0) {
    console.error(
      "[worker] no background jobs are configured (set SUPABASE_URL, SUPABASE_ANON_KEY and a job secret)",
    );
    // In production a worker with nothing to do is a misconfiguration: fail so the scheduler shows it.
    return config.NODE_ENV === "production" ? 1 : 0;
  }
  if (!groups.leases)
    console.log("[worker] JOB_RUNNER_DB_SECRET not set: running without leases or heartbeats");

  if (argv.includes("--once")) {
    const exit = hooks.exit ?? ((code: number) => process.exit(code));
    const deadline = setTimeout(() => {
      console.error(`[worker] the pass did not finish within ${ONCE_DEADLINE_MS / 1000} s; stopping`);
      exit(1);
    }, ONCE_DEADLINE_MS);
    deadline.unref();
    // Each job gets at most what is left of the pass (and no retry after a timeout), so one slow job cannot use up
    // the pass silently; the pass always ends before the hard deadline above.
    const started = Date.now();
    const outcomes = [];
    for (const [job, o] of [
      ...groups.minute.map((j) => [j, opts] as const),
      ...groups.frequent.map((j) => [j, frequentOpts] as const),
    ]) {
      const left = ONCE_DEADLINE_MS - 5_000 - (Date.now() - started);
      if (left < 1_000) {
        outcomes.push({
          job: job.name,
          status: "failed" as const,
          processed: 0,
          attempts: 0,
          error: "no time left in this pass",
        });
        continue;
      }
      const own = job.timeoutMs ?? o.timeoutMs ?? 45_000;
      // A short lease (about one cron period): if this process exits with a timed-out run still going, the next
      // pass is kept out for a minute, not five.
      outcomes.push(await runJob(job, { ...o, timeoutMs: Math.min(own, left), leaseSeconds: 60 }, secrets));
    }
    clearTimeout(deadline);
    for (const o of outcomes)
      console.log(
        `[worker] ${o.job}: ${o.status}${o.status === "ok" ? ` (${o.processed})` : ""}${o.error ? ` ${o.error}` : ""}`,
      );
    await monitor.flush(2000);
    return outcomes.some((o) => o.status === "failed") ? 1 : 0;
  }

  const minute = startJobLoop(groups.minute, 60_000, opts, secrets);
  const frequent = startJobLoop(groups.frequent, 3_000, frequentOpts, secrets);
  void minute.tick();
  console.log(`[worker] running ${all.map((j) => j.name).join(", ")}`);
  const keepAlive = setInterval(() => undefined, 1 << 30);
  await (hooks.stopSignal ??
    new Promise<void>((resolve) => {
      process.once("SIGTERM", () => resolve());
      process.once("SIGINT", () => resolve());
    }));
  minute.stop();
  frequent.stop();
  // Let a run in progress finish (it releases its lease), but never wait for ever.
  await Promise.race([
    Promise.all([minute.idle(), frequent.idle()]),
    new Promise((resolve) => setTimeout(resolve, STOP_WAIT_MS).unref()),
  ]);
  clearInterval(keepAlive);
  await monitor.flush(2000);
  console.log("[worker] stopped");
  return 0;
}

const invokedDirectly = Boolean(process.argv[1]) && import.meta.url === pathToFileURL(process.argv[1]!).href;
if (invokedDirectly) {
  main().then(
    (code) => process.exit(code),
    (err) => {
      console.error("[worker] failed to start:", err instanceof Error ? err.message : "unknown error");
      process.exit(1);
    },
  );
}
