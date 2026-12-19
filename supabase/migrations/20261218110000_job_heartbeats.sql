-- Background job leases and heartbeats (phase 4, launch blocker 3).
--
-- The money and safety jobs (booking expiry, no-show refunds, settlement, map-coordinate purge, payouts, LiveKit room
-- removal) are database functions that already lock their rows (FOR UPDATE SKIP LOCKED or leased claims) and post
-- through idempotent ledger keys, so running them twice or in parallel never refunds, settles or pays twice. What was
-- missing: a way to run them outside the API process (which sleeps on free hosting), to stop two runners doing the same
-- job at the same moment, and to see when a job last succeeded or keeps failing. This migration adds:
--   * private.job_heartbeats: one row per job name with its lease (holder, lease_until), last start, last success,
--     last error (short, written by the runner without secrets or personal data), consecutive failures and run count;
--   * public.jobs_claim / public.jobs_finish: the runner's narrow capability, guarded by the integration secret
--     'job_runner' (set with private.set_integration_secret('job_runner', '<JOB_RUNNER_DB_SECRET>')), like the other
--     job functions; nothing else can read or write the table;
--   * public.admin_job_health: moderators and admins see each job's state and whether it is overdue (the four booking
--     jobs are listed from the start, so one that never ran is overdue rather than missing).
-- A runner without the secret still runs the jobs (they are safe on their own); it just has no lease or heartbeat.
--
-- Also widens private.integration_secrets' allowed names by 'job_runner'.
-- Not changed: any job function, grant or policy. Rollback: docs/rollback/20261218_job_heartbeats.rollback.sql.

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places', 'discovery', 'verification', 'payouts',
                  'payments', 'job_runner'));

create table private.job_heartbeats (
  job text primary key check (job ~ '^[a-z][a-z0-9_]{2,39}$'),
  lease_holder text check (lease_holder is null or char_length(lease_holder) between 1 and 80),
  lease_until timestamptz,
  last_started_at timestamptz,
  last_finished_at timestamptz,
  last_success_at timestamptz,
  last_error_at timestamptz,
  last_error text check (last_error is null or char_length(last_error) <= 300),
  last_processed int check (last_processed is null or last_processed >= 0),
  consecutive_failures int not null default 0 check (consecutive_failures >= 0),
  runs bigint not null default 0 check (runs >= 0)
);
revoke all on private.job_heartbeats from public, anon, authenticated;
-- The booking jobs every environment needs: listed from the start, so one that never runs shows as overdue instead of
-- being missing. Payouts and LiveKit room removal appear once they first run (they are optional per environment).
insert into private.job_heartbeats (job)
values ('booking_expire'), ('booking_purge_places'), ('booking_no_show'), ('booking_settle');

-- Takes the job's lease for p_lease_seconds (10..900) unless another holder has an unexpired one. True when taken.
create function public.jobs_claim(p_secret text, p_job text, p_holder text, p_lease_seconds int default 300)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  taken boolean;
begin
  if not private.integration_secret_ok('job_runner', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_job is null or p_job !~ '^[a-z][a-z0-9_]{2,39}$' or p_holder is null
     or char_length(p_holder) not between 1 and 80 then
    raise exception 'Invalid job or holder.' using errcode = '22023';
  end if;
  insert into private.job_heartbeats (job) values (p_job) on conflict (job) do nothing;
  update private.job_heartbeats
  set lease_holder = p_holder,
      lease_until = now() + make_interval(secs => least(greatest(coalesce(p_lease_seconds, 300), 10), 900)),
      last_started_at = now()
  where job = p_job and (lease_until is null or lease_until <= now() or lease_holder = p_holder)
  returning true into taken;
  return coalesce(taken, false);
end;
$$;
revoke execute on function public.jobs_claim(text, text, text, int) from public;
grant execute on function public.jobs_claim(text, text, text, int) to anon, authenticated;

-- Records how the run went and releases the lease. Only the lease holder can finish a run.
create function public.jobs_finish(p_secret text, p_job text, p_holder text, p_ok boolean, p_processed int,
                                   p_error text default null)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  done boolean;
begin
  if not private.integration_secret_ok('job_runner', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  update private.job_heartbeats
  set lease_holder = null,
      lease_until = null,
      last_finished_at = now(),
      runs = runs + 1,
      last_processed = greatest(coalesce(p_processed, 0), 0),
      last_success_at = case when p_ok then now() else last_success_at end,
      consecutive_failures = case when p_ok then 0 else consecutive_failures + 1 end,
      last_error_at = case when p_ok then last_error_at else now() end,
      last_error = case when p_ok then last_error else left(coalesce(nullif(btrim(p_error), ''), 'failed'), 300) end
  where job = p_job and lease_holder = p_holder
  returning true into done;
  return coalesce(done, false);
end;
$$;
revoke execute on function public.jobs_finish(text, text, text, boolean, int, text) from public;
grant execute on function public.jobs_finish(text, text, text, boolean, int, text) to anon, authenticated;

-- What admins see. A job is overdue when it has never succeeded since it first ran, or its last success is older than
-- p_overdue_minutes (default 15; the jobs run every minute or more often).
create function public.admin_job_health(p_overdue_minutes int default 15)
returns table (job text, last_success_at timestamptz, last_error_at timestamptz, last_error text,
               consecutive_failures int, runs bigint, running boolean, overdue boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select h.job, h.last_success_at, h.last_error_at, h.last_error, h.consecutive_failures, h.runs,
         coalesce(h.lease_until > now(), false),
         h.last_success_at is null
           or h.last_success_at < now() - make_interval(mins => least(greatest(coalesce(p_overdue_minutes, 15), 1), 1440))
  from private.job_heartbeats h
  order by h.job;
end;
$$;
revoke execute on function public.admin_job_health(int) from public, anon;
grant execute on function public.admin_job_health(int) to authenticated;
