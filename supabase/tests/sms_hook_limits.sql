-- Phone verification SMS gate (migration 20261218120000_sms_hook_limits.sql). Always rolls back.
-- Every result must start with "ok".
do $$
declare
  secret text := 'sms-hook-test-secret-0123456789abcdef0123456789abcdef';
  u1 uuid := gen_random_uuid();
  u2 uuid := gen_random_uuid();
  r text := ''; v text; n bigint; i int; verdicts text;
begin
  perform private.set_integration_secret('sms_hook', secret);

  -- ===== Privileges =====
  r := r || case when not has_table_privilege('anon', 'private.sms_hook_log', 'select')
                  and not has_table_privilege('authenticated', 'private.sms_hook_log', 'select')
                  and not has_table_privilege('authenticated', 'private.sms_hook_log', 'insert')
                  and not has_table_privilege('authenticated', 'private.sms_hook_log', 'update')
                  and not has_table_privilege('authenticated', 'private.sms_hook_log', 'delete')
                  and not has_table_privilege('anon', 'private.sms_hook_log', 'insert')
                  and not has_table_privilege('anon', 'private.sms_hook_log', 'update')
                  and not has_table_privilege('anon', 'private.sms_hook_log', 'delete')
                  and (select relrowsecurity from pg_class where oid = 'private.sms_hook_log'::regclass)
                 then 'ok no client can read the SMS log; ' else 'FAIL log privileges; ' end;
  set local role anon;
  begin
    perform public.sms_hook_admit('wrong-secret-wrong-secret-wrong-secret', 'msg_1', u1, '+919876543210');
    r := r || 'FAIL admitted with a wrong secret; ';
  exception when insufficient_privilege then r := r || 'ok a wrong secret cannot use the gate; ';
  end;

  -- ===== Destinations =====
  verdicts := '';
  foreach v in array array['+14155550100', '+449876543210', '+915876543210', '9876543210', '+91987654321', '+919876543210x'] loop
    verdicts := verdicts || public.sms_hook_admit(secret, 'dest_' || v, u2, v) || ',';
  end loop;
  r := r || case when verdicts = 'not_allowed,not_allowed,not_allowed,not_allowed,not_allowed,not_allowed,'
                 then 'ok only Indian mobile numbers (+91, 6-9, 10 digits) receive codes; '
                 else 'FAIL destinations ' || verdicts || '; ' end;

  -- ===== Replay and retries =====
  v := public.sms_hook_admit(secret, 'msg_a1', u1, '+919876543210');
  r := r || case when v = 'send' then 'ok a first request is sent; ' else 'FAIL first ' || v || '; ' end;
  v := public.sms_hook_admit(secret, 'msg_a1', u1, '+919876543210');
  r := r || case when v = 'duplicate' then 'ok the same delivery again is a duplicate and sends nothing; ' else 'FAIL replay ' || v || '; ' end;

  -- A refused delivery repeated gets the same refusal, not a send.
  r := r || case when public.sms_hook_admit(secret, 'dest_+14155550100', u2, '+14155550100') = 'not_allowed'
                 then 'ok a refused delivery repeated is refused again; ' else 'FAIL refused replay; ' end;
  -- Refused attempts do not count towards the limits: u2 has six refusals and can still get a code.
  r := r || case when public.sms_hook_admit(secret, 'msg_u2_ok', u2, '+919000000001') = 'send'
                 then 'ok refused attempts do not use up the limits; ' else 'FAIL refusals counted; ' end;

  -- ===== Per-account limit: 3 in 15 minutes =====
  perform public.sms_hook_admit(secret, 'msg_a2', u1, '+919876543210');
  perform public.sms_hook_admit(secret, 'msg_a3', u1, '+919876543211');
  v := public.sms_hook_admit(secret, 'msg_a4', u1, '+919876543212');
  r := r || case when v = 'user_limit' then 'ok a fourth code for one account within 15 minutes is refused; '
                 else 'FAIL user limit ' || v || '; ' end;
  reset role;
  update private.sms_hook_log set created_at = now() - interval '20 minutes' where user_id = u1;
  set local role anon;
  v := public.sms_hook_admit(secret, 'msg_a5', u1, '+919876543213');
  r := r || case when v = 'send' then 'ok the 15-minute window passes; ' else 'FAIL window ' || v || '; ' end;
  -- 8 per 24 hours.
  reset role;
  update private.sms_hook_log set created_at = now() - interval '2 hours' where user_id = u1;
  insert into private.sms_hook_log (webhook_id, user_id, phone_hash, outcome)
  select 'old_' || g, u1, repeat('a', 64), 'send' from generate_series(1, 4) g;
  update private.sms_hook_log set created_at = now() - interval '3 hours' where webhook_id like 'old_%';
  set local role anon;
  v := public.sms_hook_admit(secret, 'msg_a6', u1, '+919876543214');
  r := r || case when v = 'user_limit' then 'ok an account gets at most 8 codes a day; ' else 'FAIL daily user limit ' || v || '; ' end;

  -- ===== Per-number limit: 5 per 24 hours across accounts =====
  verdicts := '';
  for i in 1..6 loop
    verdicts := verdicts || public.sms_hook_admit(secret, 'msg_p' || i, gen_random_uuid(), '+917000000001') || ',';
  end loop;
  r := r || case when verdicts = 'send,send,send,send,send,phone_limit,'
                 then 'ok one number gets at most 5 codes a day, whichever account asks; '
                 else 'FAIL phone limit ' || verdicts || '; ' end;

  -- ===== Platform circuit breaker: 300 per hour =====
  reset role;
  insert into private.sms_hook_log (webhook_id, user_id, phone_hash, outcome)
  select 'bulk_' || g, null, md5(g::text) || md5(g::text), 'send' from generate_series(1, 300) g;
  set local role anon;
  v := public.sms_hook_admit(secret, 'msg_g1', gen_random_uuid(), '+918000000001');
  r := r || case when v = 'global_limit' then 'ok the platform stops sending after 300 codes in an hour; '
                 else 'FAIL global limit ' || v || '; ' end;
  reset role;

  -- ===== Nothing readable is stored =====
  select count(*) into n from private.sms_hook_log
  where phone_hash = encode(sha256(convert_to('+919876543210', 'UTF8')), 'hex');
  r := r || case when n = 0 and exists (select 1 from private.sms_hook_log where webhook_id = 'msg_a1'
                    and phone_hash = encode(sha256(convert_to(secret || ':+919876543210', 'UTF8')), 'hex'))
                 then 'ok numbers are stored only as hashes salted with the secret (an unsalted hash matches nothing); '
                 else 'FAIL number storage; ' end;
  -- Old rows are cleaned up.
  update private.sms_hook_log set created_at = now() - interval '31 days' where webhook_id = 'msg_a1';
  set local role anon;
  perform public.sms_hook_admit(secret, 'msg_cleanup', gen_random_uuid(), '+918000000002');
  reset role;
  r := r || case when exists (select 1 from private.sms_hook_log where webhook_id = 'msg_a1'
                                and user_id is null and phone_hash is null)
                  and exists (select 1 from private.sms_hook_log where webhook_id = 'msg_cleanup'
                              and user_id is not null and phone_hash is not null)
                 then 'ok after 30 days a row keeps no account id or number hash; ' else 'FAIL cleanup; ' end;
  -- A cleared row still blocks a replay of its delivery id.
  set local role anon;
  r := r || case when public.sms_hook_admit(secret, 'msg_a1', gen_random_uuid(), '+918000000003') = 'duplicate'
                 then 'ok a cleared row still refuses a replay; ' else 'FAIL replay after cleanup; ' end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
