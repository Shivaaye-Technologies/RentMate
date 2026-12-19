import { describe, expect, it, vi } from "vitest";
import { loadConfig } from "../src/config.js";
import {
  buildJobs,
  configSecrets,
  runJob,
  runJobsOnce,
  safeErrorMessage,
  startJobLoop,
  type Job,
  type JobLeases,
} from "../src/jobs/runner.js";
import { main } from "../src/worker.js";

const noSleep = async () => undefined;
const quiet = () => undefined;

function fakeLeases(opts: { taken?: boolean; claimThrows?: boolean; finishThrows?: boolean } = {}) {
  const calls: string[] = [];
  const leases: JobLeases = {
    async claim(job, holder, secs) {
      calls.push(`claim ${job} ${holder} ${secs}`);
      if (opts.claimThrows) throw new Error("lease store down");
      return opts.taken ?? true;
    },
    async finish(job, holder, ok, processed, error) {
      calls.push(`finish ${job} ${ok} ${processed}${error ? ` ${error}` : ""}`);
      if (opts.finishThrows) throw new Error("heartbeat store down");
      return true;
    },
  };
  return { leases, calls };
}

const job = (name: string, run: () => Promise<number>, lease?: boolean): Job => ({ name, run, lease });

describe("runJob", () => {
  it("runs under a lease and records the success with the processed count", async () => {
    const { leases, calls } = fakeLeases();
    const out = await runJob(
      job("booking_expire", async () => 3),
      { holder: "w1", leases, log: quiet },
    );
    expect(out).toEqual({ job: "booking_expire", status: "ok", processed: 3, attempts: 1 });
    expect(calls).toEqual(["claim booking_expire w1 300", "finish booking_expire true 3"]);
  });

  it("skips the job when another runner holds the lease (no double run)", async () => {
    const { leases, calls } = fakeLeases({ taken: false });
    const run = vi.fn(async () => 1);
    const out = await runJob(job("booking_settle", run), { holder: "w2", leases, log: quiet });
    expect(out.status).toBe("skipped");
    expect(run).not.toHaveBeenCalled();
    expect(calls).toEqual(["claim booking_settle w2 300"]);
  });

  it("retries with backoff, then succeeds and records one success", async () => {
    const { leases, calls } = fakeLeases();
    const waits: number[] = [];
    let n = 0;
    const out = await runJob(
      job("payouts", async () => {
        if (++n < 3) throw new Error("temporary");
        return 2;
      }),
      { holder: "w", leases, log: quiet, backoffMs: 100, sleep: async (ms) => void waits.push(ms) },
    );
    expect(out).toMatchObject({ status: "ok", processed: 2, attempts: 3 });
    expect(waits).toEqual([100, 200]);
    expect(calls.filter((c) => c.startsWith("finish"))).toEqual(["finish payouts true 2"]);
  });

  it("gives up after the retries, records the failure and reports it once, without secrets or personal data", async () => {
    const { leases, calls } = fakeLeases();
    const report = vi.fn();
    const logs: string[] = [];
    const secret = "booking-jobs-secret-0123456789abcdef0123";
    const out = await runJob(
      job("booking_no_show", async () => {
        throw new Error(`rpc failed for ana@example.com +91 98765 43210 key=${secret} Bearer abc.def.ghi`);
      }),
      {
        holder: "w",
        leases,
        retries: 2,
        sleep: noSleep,
        report,
        log: (m) => logs.push(m),
        logError: (m) => logs.push(m),
      },
      [secret],
    );
    expect(out.status).toBe("failed");
    expect(out.attempts).toBe(3);
    for (const text of [out.error!, ...logs, ...calls, String(report.mock.calls[0]![0].message)]) {
      expect(text).not.toContain("ana@example.com");
      expect(text).not.toContain("98765");
      expect(text).not.toContain(secret);
      expect(text).not.toContain("abc.def.ghi");
    }
    expect(calls.at(-1)).toMatch(/^finish booking_no_show false 0 /);
    expect(report).toHaveBeenCalledTimes(1);
    expect(report.mock.calls[0]![1]).toEqual({ job: "booking_no_show", attempts: 3 });
  });

  it("still runs the job when the lease store is down (the jobs are safe on their own)", async () => {
    const { leases } = fakeLeases({ claimThrows: true });
    const logs: string[] = [];
    const opts = { holder: "w", leases, log: quiet, logError: (m: string) => logs.push(m) };
    const out = await runJob(
      job("booking_expire", async () => 1),
      opts,
    );
    expect(out.status).toBe("ok");
    await runJob(
      job("booking_expire", async () => 1),
      opts,
    );
    expect(logs.filter((l) => /lease unavailable/.test(l))).toHaveLength(1); // said once, not every minute
  });

  it("a heartbeat failure after the run does not turn a success into a failure", async () => {
    const { leases } = fakeLeases({ finishThrows: true });
    const out = await runJob(
      job("booking_expire", async () => 4),
      { holder: "w", leases, log: quiet },
    );
    expect(out).toMatchObject({ status: "ok", processed: 4 });
  });

  it("frequent jobs skip the lease, and record a heartbeat at most once a minute", async () => {
    const { leases, calls } = fakeLeases();
    let t = 1_000_000;
    const opts = { holder: "w", leases, log: quiet, now: () => t };
    const kick = job("livekit_room_removal", async () => 0, false);
    await runJob(kick, opts);
    t += 3_000;
    await runJob(kick, opts);
    t += 60_000;
    await runJob(kick, opts);
    expect(calls).toEqual([
      "claim livekit_room_removal w 10",
      "finish livekit_room_removal true 0",
      "claim livekit_room_removal w 10",
      "finish livekit_room_removal true 0",
    ]);
  });

  it("a run that hangs fails at its deadline and is not retried beside itself", async () => {
    let starts = 0;
    const hung = {
      name: "booking_settle",
      timeoutMs: 20,
      run: () => (starts++, new Promise<number>(() => undefined)),
    };
    const out = await runJob(hung, { holder: "w", log: quiet, logError: quiet, retries: 3, sleep: noSleep });
    expect(out.status).toBe("failed");
    expect(out.error).toMatch(/did not finish within/);
    expect(starts).toBe(1);
  });

  it("a timed-out run keeps its lease, blocks new runs of that job until it ends, then records how it ended", async () => {
    const { leases, calls } = fakeLeases();
    let release!: (n: number) => void;
    let starts = 0;
    const slow = {
      name: "booking_settle",
      timeoutMs: 20,
      run: () => (starts++, new Promise<number>((resolve) => (release = resolve))),
    };
    const errors: string[] = [];
    const opts = { holder: "w", leases, log: quiet, logError: (m: string) => errors.push(m), sleep: noSleep };
    const first = await runJob(slow, opts);
    expect(first.status).toBe("failed");
    // The lease is not released at the deadline: other runners stay out while the run may still be working.
    expect(calls).toEqual(["claim booking_settle w 300"]);
    // The next tick in this process does not start a second copy beside the stuck one (and warns once).
    expect((await runJob(slow, opts)).status).toBe("skipped");
    expect((await runJob(slow, opts)).status).toBe("skipped");
    expect(starts).toBe(1);
    expect(errors.filter((m) => /still going after its deadline/.test(m))).toHaveLength(1);
    // When the stuck run finally ends, its result is recorded and the lease released; then the job runs again.
    release(4);
    await new Promise((r) => setTimeout(r, 0));
    await new Promise((r) => setTimeout(r, 0));
    expect(calls).toContain("finish booking_settle true 4");
    const again = await runJob({ ...slow, run: async () => (starts++, 0) }, opts);
    expect(again.status).toBe("ok");
    expect(starts).toBe(2);
  });

  it("reports a failing job when it starts failing, then at most every 15 minutes", async () => {
    let t = 0;
    const report = vi.fn();
    const opts = { holder: "w", retries: 0, log: quiet, logError: quiet, report, now: () => t };
    const failing = job("payouts", async () => {
      throw new Error("down");
    });
    await runJob(failing, opts);
    t += 60_000;
    await runJob(failing, opts);
    expect(report).toHaveBeenCalledTimes(1);
    t += 15 * 60_000;
    await runJob(failing, opts);
    expect(report).toHaveBeenCalledTimes(2);
    await runJob(
      job("payouts", async () => 1),
      opts,
    ); // recovers
    await runJob(failing, opts); // fails again: reported at once
    expect(report).toHaveBeenCalledTimes(3);
  });

  it("logs the work done when a job processed something", async () => {
    const logs: string[] = [];
    await runJob(
      job("booking_expire", async () => 2),
      { holder: "w", log: (m) => logs.push(m) },
    );
    await runJob(
      job("booking_settle", async () => 0),
      { holder: "w", log: (m) => logs.push(m) },
    );
    expect(logs).toEqual(["[jobs] booking_expire: processed 2"]);
  });

  it("a monitoring failure never breaks the runner", async () => {
    const out = await runJob(
      job("payouts", async () => {
        throw new Error("down");
      }),
      {
        holder: "w",
        retries: 0,
        log: quiet,
        report: () => {
          throw new Error("monitor down");
        },
      },
    );
    expect(out.status).toBe("failed");
  });
});

describe("runJobsOnce and startJobLoop", () => {
  it("runs every job in order and one failure does not stop the others", async () => {
    const order: string[] = [];
    const out = await runJobsOnce(
      [
        job("booking_expire", async () => (order.push("expire"), 1)),
        job("booking_no_show", async () => {
          order.push("no_show");
          throw new Error("x");
        }),
        job("booking_settle", async () => (order.push("settle"), 2)),
      ],
      { holder: "w", retries: 0, log: quiet },
    );
    expect(order).toEqual(["expire", "no_show", "settle"]);
    expect(out.map((o) => o.status)).toEqual(["ok", "failed", "ok"]);
  });

  it("a loop never overlaps itself", async () => {
    let release!: () => void;
    let runs = 0;
    const slow = job("booking_settle", () => {
      runs++;
      return new Promise<number>((resolve) => (release = () => resolve(1)));
    });
    const loop = startJobLoop([slow], 60_000, { holder: "w", log: quiet });
    const first = loop.tick();
    const second = loop.tick();
    expect(second).toBe(first);
    let idle = false;
    const waiting = loop.idle().then(() => (idle = true));
    await new Promise((r) => setTimeout(r, 5));
    expect(idle).toBe(false); // a clean stop waits for the run in progress
    release();
    await first;
    await waiting;
    expect(idle).toBe(true);
    expect(runs).toBe(1);
    loop.stop();
  });
});

describe("safeErrorMessage", () => {
  it("removes secrets, tokens and personal data and caps the length", () => {
    const m = safeErrorMessage(
      new Error(
        `x eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxIn0.c2lnbmF0dXJl ${"a".repeat(40)} deadbeefdeadbeefdeadbeefdeadbeef raj@x.in ${"y".repeat(400)}`,
      ),
    );
    expect(m).not.toMatch(/eyJ|raj@x\.in|deadbeef|aaaaaaaa/);
    expect(m.length).toBeLessThanOrEqual(300);
  });
  it("handles non-errors", () => {
    expect(safeErrorMessage(undefined)).toBe("Unknown error");
    expect(safeErrorMessage("plain")).toBe("plain");
  });
});

describe("buildJobs", () => {
  const base = {
    NODE_ENV: "test",
    SUPABASE_URL: "https://project.supabase.co",
    SUPABASE_ANON_KEY: "publishable-key-0123456789",
  };
  it("adds only the jobs whose database capability is configured", () => {
    expect(buildJobs(loadConfig({ NODE_ENV: "test" })).minute).toEqual([]);
    const none = buildJobs(loadConfig(base));
    expect(none.minute).toEqual([]);
    expect(none.leases).toBeNull();
    const g = buildJobs(
      loadConfig({
        ...base,
        BOOKING_JOBS_DB_SECRET: "b".repeat(40),
        PAYOUTS_DB_SECRET: "p".repeat(40),
        PAYOUT_PROVIDER: "sandbox",
        JOB_RUNNER_DB_SECRET: "j".repeat(40),
      }),
    );
    expect(g.minute.map((j) => j.name)).toEqual([
      "booking_expire",
      "booking_purge_places",
      "booking_no_show",
      "booking_settle",
      "payouts",
    ]);
    expect(g.leases).not.toBeNull();
    expect(g.frequent).toEqual([]); // LiveKit is not configured here
  });
  it("lists the configured secret values for redaction", () => {
    const s = configSecrets(loadConfig({ ...base, BOOKING_JOBS_DB_SECRET: "b".repeat(40) }));
    expect(s).toContain("b".repeat(40));
    expect(s).toContain("publishable-key-0123456789");
  });
  it("defaults to running jobs in the API process; frequent or false hand them to the worker", () => {
    expect(loadConfig({ NODE_ENV: "test" }).IN_PROCESS_JOBS).toBe("true");
    expect(loadConfig({ NODE_ENV: "test", IN_PROCESS_JOBS: "frequent" }).IN_PROCESS_JOBS).toBe("frequent");
    expect(loadConfig({ NODE_ENV: "test", IN_PROCESS_JOBS: "false" }).IN_PROCESS_JOBS).toBe("false");
    expect(() => loadConfig({ NODE_ENV: "test", IN_PROCESS_JOBS: "maybe" })).toThrow();
  });
  it("never prints the job runner secret", () => {
    const config = loadConfig({ NODE_ENV: "test", JOB_RUNNER_DB_SECRET: "j".repeat(40) });
    expect(JSON.stringify(config)).not.toContain("j".repeat(40));
  });
});

describe("worker entry point", () => {
  const env = {
    NODE_ENV: "test",
    SUPABASE_URL: "http://127.0.0.1:9",
    SUPABASE_ANON_KEY: "publishable-key-0123456789",
    BOOKING_JOBS_DB_SECRET: "b".repeat(40),
  };
  it("with nothing configured: exits 0 outside production, 1 in production (so the scheduler shows it)", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(main(["--once"], { NODE_ENV: "test" })).resolves.toBe(0);
    await expect(main(["--once"], { NODE_ENV: "production" })).resolves.toBe(1);
    expect(err.mock.calls.flat().join(" ")).toMatch(/no background jobs are configured/);
    err.mockRestore();
  });

  it("an invalid configuration exits 1 and names the setting, never its value", async () => {
    const err = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(
      main(["--once"], { ...env, SUPABASE_URL: "not a url", BOOKING_JOBS_DB_SECRET: "short-secret-value" }),
    ).resolves.toBe(1);
    const printed = err.mock.calls.flat().join(" ");
    expect(printed).toMatch(/invalid configuration/);
    expect(printed).toMatch(/SUPABASE_URL|BOOKING_JOBS_DB_SECRET/);
    expect(printed).not.toContain("short-secret-value");
    expect(printed).not.toContain("not a url");
    err.mockRestore();
  });

  it("--once exits 1 when a job fails (nothing listens on the database address here)", async () => {
    const quietLog = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const quietErr = vi.spyOn(console, "error").mockImplementation(() => undefined);
    await expect(main(["--once"], env)).resolves.toBe(1);
    quietLog.mockRestore();
    quietErr.mockRestore();
  }, 40_000);

  it("loop mode stops when asked and waits for work in progress", async () => {
    const quietLog = vi.spyOn(console, "log").mockImplementation(() => undefined);
    const quietErr = vi.spyOn(console, "error").mockImplementation(() => undefined);
    let stop!: () => void;
    const stopSignal = new Promise<void>((r) => (stop = r));
    const done = main([], env, { stopSignal });
    stop();
    await expect(done).resolves.toBe(0);
    expect(quietLog.mock.calls.flat().join(" ")).toMatch(/\[worker\] stopped/);
    quietLog.mockRestore();
    quietErr.mockRestore();
  }, 40_000);
});
