-- Rollback for supabase/migrations/20261218120000_sms_hook_limits.sql. Run by hand as the owner.
-- Removes the SMS hook gate. Switch the Send SMS hook off in the Supabase dashboard first (or the hook endpoint will
-- refuse every SMS); the log holds only hashed numbers and is dropped with it. The 'sms_hook' integration secret, if one
-- was set, is removed so the allowed names can go back to the previous list.
begin;

drop function public.sms_hook_admit(text, text, uuid, text);
drop table private.sms_hook_log;

delete from private.integration_secrets where name = 'sms_hook';
alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places', 'discovery', 'verification', 'payouts',
                  'payments', 'job_runner'));

commit;
