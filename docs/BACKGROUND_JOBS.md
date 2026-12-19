# Background jobs

RentMate has six background jobs. Money must not wait for a visitor, so none of them can depend on the API process staying awake.

| Job name               | What it does                                                                       | Every     | Database capability                                        |
| ---------------------- | ---------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------- |
| `booking_expire`       | Unanswered booking requests past their start time expire; their holds are refunded | 1 minute  | `BOOKING_JOBS_DB_SECRET` (`booking_jobs`)                  |
| `booking_purge_places` | Clears cached Google coordinates 30 days after a booking ends                      | 1 minute  | same                                                       |
| `booking_no_show`      | Accepted bookings with no check-in by the end of the grace window are refunded     | 1 minute  | same                                                       |
| `booking_settle`       | Finished bookings settle after the dispute window, or go to a moderator            | 1 minute  | same                                                       |
| `payouts`              | Submits approved companion withdrawals to the payout provider (sandbox only)       | 1 minute  | `PAYOUTS_DB_SECRET` (`payouts`), `PAYOUT_PROVIDER`         |
| `livekit_room_removal` | Removes blocked, suspended or removed people from LiveKit call rooms               | 3 seconds | `LIVE_WEBHOOK_DB_SECRET` (`livekit_webhook`), LiveKit keys |

## Why a duplicate run cannot pay twice

Every job is a guarded database function, or the payout worker built on them. Each one:

- locks the rows it works on (`FOR UPDATE SKIP LOCKED`, or a leased claim for payouts and room removals);
- moves a row through one state change only once (for example `requested` to `expired`);
- posts money through `private.ledger_post` or the earnings ledger with a fixed idempotency key per booking, refund or payout.

So running a job twice, in two processes at the same moment, or again after a timeout never refunds, settles or pays twice. Several suites prove this:

- `booking_expiry_job.sql` ("refunded exactly once");
- `booking_otp_release.sql` ("running again refunds nothing more");
- `scripts/test-db-concurrency.sh` #10 (two settlement runs), #13 (two payout workers) and #14 (duplicate payout webhooks).

## What the runner adds (`apps/api/src/jobs/runner.ts`, migration `20261218110000_job_heartbeats`)

- **A lease per job.** `public.jobs_claim` and `public.jobs_finish` are guarded by the integration secret `job_runner`. Two runners do not work the same job at the same moment, and a dead runner's lease expires after at most 15 minutes. Room removal runs every 3 seconds and skips the lease; its claims are already leased in the database.
- **A deadline per run.** A run that takes longer than 45 seconds (10 seconds for room removal) counts as failed, so one hung database call cannot stall the other jobs. A run that timed out may still be working, so it is never retried, and while it is still going no new run of that job starts in the same process; its lease is kept until it ends (or until the lease expires), so other runners stay out too. When it ends, its result is recorded. The HTTP calls themselves are not cancelled at the deadline.
- **Retries.** A failed job is retried twice, after 1 s and then 2 s, and the next run picks it up after that. Payouts keep their own per-payout attempts and backoff in the database. An unknown provider outcome is never released.
- **Visible failures.** Each run records:
  - the last start, success and error (at most 300 characters, with secrets and personal data removed);
  - consecutive failures and the run count.

  Moderators and admins read this through `public.admin_job_health()`. A job is overdue when it has not succeeded within 15 minutes. The four booking jobs are listed from the start, so one that never ran shows as overdue instead of being missing; payouts and room removal appear once they first run. Room removal records a heartbeat once a minute.

  A job that still fails after its retries is sent to error monitoring when monitoring is configured (`docs/ERROR_MONITORING.md`). It is reported when it starts failing, then at most every 15 minutes while it keeps failing. Successful runs that processed something are logged with their count.

- **One runner for both places.** The API and the standalone worker run the same code. `IN_PROCESS_JOBS` decides what the API runs:

  | `IN_PROCESS_JOBS` | The API runs                  | Pair it with                                                       |
  | ----------------- | ----------------------------- | ------------------------------------------------------------------ |
  | `true` (default)  | every job                     | nothing else needed, but the jobs stop while the API sleeps        |
  | `frequent`        | room removal only (every 3 s) | a scheduled worker (`worker:once` every minute) for the money jobs |
  | `false`           | nothing                       | an always-on worker (`worker`), which also runs room removal       |

## Running the jobs outside the API

The standalone worker is `apps/api/src/worker.ts`, built to `apps/api/dist/worker.js`. It has two modes:

- **`npm run worker:once --workspace apps/api`** (`node dist/worker.js --once`): one pass of every configured job, then it exits. The exit code is 1 if any job failed, if the pass took longer than 50 seconds (each job gets at most the time left in the pass, so a slow job shows as failed rather than starving the jobs after it), if the configuration is invalid, or (in production) if no job is configured, so the scheduler marks the run as failed. Use it for a scheduler such as a Render cron job, with the schedule `* * * * *` (every minute), and set `IN_PROCESS_JOBS=frequent` on the API.
- **`npm run worker --workspace apps/api`** (`node dist/worker.js`): keeps running, money jobs every minute and room removal every 3 seconds. On SIGTERM it stops its timers and waits up to 10 seconds for a run in progress to finish (and release its lease). Use it for an always-on background worker, and set `IN_PROCESS_JOBS=false` on the API.

The worker needs these environment values, which are the same as the API's:

- `SUPABASE_URL` and `SUPABASE_ANON_KEY`;
- the job secrets above;
- `JOB_RUNNER_DB_SECRET` (optional, for the lease and heartbeat);
- `MONITORING_*` (optional).

It needs no service-role key.

Room removal every 3 seconds needs an always-on process: the API (with `true` or `frequent`) or the continuous worker. A once-a-minute cron job alone would remove people from calls up to a minute late, which is why the cron setup keeps it in the API with `frequent`. Running a job in both places is safe, just redundant.

### Example Render service (not added to `render.yaml`)

Adding a service to `render.yaml` creates a paid Render service when the blueprint syncs. Choosing a plan is an owner decision, so this build does not do it. A cron job would look like this:

```yaml
- type: cron
  name: rentmate-jobs
  runtime: node
  plan: starter # owner decision
  schedule: "* * * * *"
  rootDir: .
  buildCommand: npm ci --include=dev && npm run build --workspace apps/api
  startCommand: npm run worker:once --workspace apps/api
  envVars:
    - key: NODE_VERSION
      value: "20"
    - key: SUPABASE_URL
      sync: false
    - key: SUPABASE_ANON_KEY
      sync: false
    - key: BOOKING_JOBS_DB_SECRET
      sync: false
    - key: PAYOUT_PROVIDER
      sync: false
    - key: PAYOUTS_DB_SECRET
      sync: false
    - key: JOB_RUNNER_DB_SECRET
      sync: false
```

For an always-on worker use `type: worker` and `startCommand: npm run worker --workspace apps/api`, and add `LIVE_WEBHOOK_DB_SECRET`, `LIVEKIT_URL`, `LIVEKIT_API_KEY` and `LIVEKIT_API_SECRET` so that room removal also runs there.

## Setup order (each step needs owner approval)

1. Apply migration `20261218110000_job_heartbeats` with the others, in the order of `docs/DEPLOYMENT_MIGRATION_ORDER.md`.
2. Generate a long random value. Store it once with `select private.set_integration_secret('job_runner', '<value>');` and set it as `JOB_RUNNER_DB_SECRET` on the API and the worker.
3. Create the worker service (cron or background worker) on a plan the owner chooses.
4. Check `public.admin_job_health()`: the four booking jobs, and payouts and room removal where configured, should show a recent `last_success_at` and `overdue = false`.
5. Set `IN_PROCESS_JOBS` on the API: `frequent` with a cron worker, `false` with an always-on worker.

## What remains blocked

- **Render plan and the worker service.** Both need the owner's decision and billing; no Render setting was changed.
- **The `job_runner` secret.** It must be generated and stored in each environment.
- **Admin console view of job health.** The database function exists; the console screen is a follow-up.
- **Rollback.** `docs/rollback/20261218_job_heartbeats.rollback.sql` removes the table, the functions and the `job_runner` secret. Runners then log once per job that the lease is unavailable and run without it; unset `JOB_RUNNER_DB_SECRET` to silence that. Re-applying the migration needs the secret stored again. To return to in-process jobs only, set `IN_PROCESS_JOBS=true` and stop the worker.
