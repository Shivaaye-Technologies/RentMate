-- Rollback for supabase/migrations/20261218110000_job_heartbeats.sql. Run by hand as the owner.
-- Removes the job lease and heartbeat table and its three functions. The jobs themselves are unaffected and stay safe
-- to run (their own row locks and idempotent ledger keys); runners log "lease unavailable" once per job and keep
-- running without leases or heartbeats. The 'job_runner' integration secret, if one was set, is removed so the allowed
-- names can go back to the previous list. Roll back 20261218120000_sms_hook_limits first: the name list restored here
-- does not include 'sms_hook'.
begin;

drop function public.admin_job_health(int);
drop function public.jobs_finish(text, text, text, boolean, int, text);
drop function public.jobs_claim(text, text, text, int);
drop table private.job_heartbeats;

delete from private.integration_secrets where name = 'job_runner';
alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places', 'discovery', 'verification', 'payouts',
                  'payments'));

commit;
