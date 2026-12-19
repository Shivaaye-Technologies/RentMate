-- Background job leases and heartbeats (migration 20261218110000_job_heartbeats.sql). Always rolls back.
-- Every result must start with "ok".
do $$
declare
  secret text := 'job-runner-test-secret-0123456789abcdef0123456789abcdef';
  modr uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  r text := ''; ok boolean; n bigint; t text; h record;
begin
  perform private.set_integration_secret('job_runner', secret);
  insert into auth.users (id, email, aud, role)
  select u, u::text || '@jobs.test', 'authenticated', 'authenticated' from unnest(array[modr, mb]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[modr, mb]) u;
  insert into private.user_roles (user_id, role) values (modr, 'moderator');

  -- ===== Privileges =====
  r := r || case when not has_table_privilege('anon', 'private.job_heartbeats', 'select')
                  and not has_table_privilege('authenticated', 'private.job_heartbeats', 'select')
                  and not has_table_privilege('authenticated', 'private.job_heartbeats', 'update')
                 then 'ok no client can read or write the heartbeat table; ' else 'FAIL table privileges; ' end;
  set local role anon;
  begin
    perform public.jobs_claim('wrong-secret-wrong-secret-wrong-secret', 'booking_expire', 'runner-a', 60);
    r := r || 'FAIL claimed with a wrong secret; ';
  exception when insufficient_privilege then r := r || 'ok a wrong secret cannot claim a job; ';
  end;
  begin
    perform public.jobs_finish(null, 'booking_expire', 'runner-a', true, 0);
    r := r || 'FAIL finished without a secret; ';
  exception when insufficient_privilege then r := r || 'ok finishing needs the secret too; ';
  end;
  begin
    perform public.jobs_claim(secret, 'Bad Name; drop', 'runner-a', 60);
    r := r || 'FAIL odd job name accepted; ';
  exception when sqlstate '22023' then r := r || 'ok job names are validated; ';
  end;

  -- ===== Leases: one runner at a time per job =====
  ok := public.jobs_claim(secret, 'booking_expire', 'runner-a', 60);
  r := r || case when ok then 'ok the first runner takes the lease; ' else 'FAIL first claim; ' end;
  ok := public.jobs_claim(secret, 'booking_expire', 'runner-b', 60);
  r := r || case when not ok then 'ok a second runner is kept out while the lease is held; ' else 'FAIL double lease; ' end;
  ok := public.jobs_claim(secret, 'booking_settle', 'runner-b', 60);
  r := r || case when ok then 'ok leases are per job; ' else 'FAIL per-job lease; ' end;
  ok := public.jobs_finish(secret, 'booking_expire', 'runner-b', true, 5);
  r := r || case when not ok then 'ok only the lease holder can finish a run; ' else 'FAIL foreign finish; ' end;
  ok := public.jobs_finish(secret, 'booking_expire', 'runner-a', true, 3);
  ok := ok and public.jobs_claim(secret, 'booking_expire', 'runner-b', 60);
  r := r || case when ok then 'ok finishing releases the lease for the next runner; ' else 'FAIL release; ' end;
  -- An expired lease (a runner that died) is taken over.
  reset role;
  update private.job_heartbeats set lease_until = now() - interval '1 second' where job = 'booking_settle';
  set local role anon;
  ok := public.jobs_claim(secret, 'booking_settle', 'runner-c', 60);
  r := r || case when ok then 'ok an expired lease from a dead runner is taken over; ' else 'FAIL takeover; ' end;
  -- Lease length is bounded: at least 10 seconds, at most 15 minutes.
  perform public.jobs_finish(secret, 'booking_settle', 'runner-c', true, 0);
  perform public.jobs_claim(secret, 'booking_settle', 'runner-c', 1);
  reset role;
  select lease_until >= now() + interval '9 seconds' into ok from private.job_heartbeats where job = 'booking_settle';
  r := r || case when ok then 'ok a lease lasts at least 10 seconds; ' else 'FAIL short lease; ' end;
  select lease_until <= now() + interval '900 seconds' + interval '1 second' into ok from private.job_heartbeats where job = 'booking_settle';
  set local role anon;
  perform public.jobs_finish(secret, 'booking_settle', 'runner-c', true, 0);
  perform public.jobs_claim(secret, 'booking_settle', 'runner-c', 100000);
  reset role;
  select ok and lease_until <= now() + interval '901 seconds' into ok from private.job_heartbeats where job = 'booking_settle';
  r := r || case when ok then 'ok a lease never lasts more than 15 minutes; ' else 'FAIL unbounded lease; ' end;

  -- ===== Heartbeats: success, failures, visibility =====
  set local role anon;
  perform public.jobs_finish(secret, 'booking_expire', 'runner-b', false, 0, repeat('x', 500));
  reset role;
  select char_length(last_error) into n from private.job_heartbeats where job = 'booking_expire';
  r := r || case when n = 300 then 'ok a long error is stored capped at 300 characters; ' else 'FAIL error length ' || n || '; ' end;
  set local role anon;
  begin
    perform public.jobs_finish('wrong-secret-wrong-secret-wrong-secret', 'booking_expire', 'runner-b', true, 0);
    r := r || 'FAIL finished with a wrong secret; ';
  exception when insufficient_privilege then r := r || 'ok a wrong secret cannot record a run; ';
  end;
  perform public.jobs_claim(secret, 'booking_expire', 'runner-b', 60);
  ok := public.jobs_claim(secret, 'booking_expire', 'runner-b', 60);
  r := r || case when ok then 'ok the same holder can renew its own lease; ' else 'FAIL renew; ' end;
  perform public.jobs_finish(secret, 'booking_expire', 'runner-b', false, 0, 'Supabase unreachable');
  reset role;
  select * into h from private.job_heartbeats where job = 'booking_expire';
  r := r || case when h.consecutive_failures = 2 and h.last_error = 'Supabase unreachable' and h.runs = 3
                      and h.last_success_at is not null and h.last_processed = 0 and h.lease_holder is null
                 then 'ok failures are counted with the last error, and the last success is kept; '
                 else 'FAIL failure record; ' end;
  set local role anon;
  perform public.jobs_claim(secret, 'booking_expire', 'runner-b', 60);
  perform public.jobs_finish(secret, 'booking_expire', 'runner-b', true, 7);
  reset role;
  select * into h from private.job_heartbeats where job = 'booking_expire';
  r := r || case when h.consecutive_failures = 0 and h.last_processed = 7 and h.last_success_at > now() - interval '1 minute'
                 then 'ok a success resets the failure count; ' else 'FAIL success reset; ' end;

  -- ===== Admin view =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform * from public.admin_job_health();
    r := r || 'FAIL member read job health; ';
  exception when insufficient_privilege then r := r || 'ok members cannot read job health; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', modr, 'role', 'authenticated')::text, true);
  select count(*) into n from public.admin_job_health();
  select overdue into ok from public.admin_job_health() where job = 'booking_expire';
  r := r || case when n = 4 and not ok then 'ok moderators see each job and a fresh job is not overdue; ' else 'FAIL health view ' || n || '; ' end;
  select overdue into ok from public.admin_job_health() where job = 'booking_no_show';
  r := r || case when ok then 'ok a booking job that never ran is listed as overdue; ' else 'FAIL never-run job; ' end;
  select running into ok from public.admin_job_health() where job = 'booking_settle';
  r := r || case when ok then 'ok a job holding its lease shows as running; ' else 'FAIL running flag; ' end;
  reset role;
  update private.job_heartbeats set last_success_at = now() - interval '1 hour' where job = 'booking_expire';
  set local role authenticated;
  select overdue into ok from public.admin_job_health() where job = 'booking_expire';
  r := r || case when ok then 'ok a job without a recent success is shown as overdue; ' else 'FAIL overdue flag; ' end;
  reset role;
  set local role anon;
  begin
    perform * from public.admin_job_health();
    r := r || 'FAIL anon read job health; ';
  exception when insufficient_privilege then r := r || 'ok anonymous callers cannot read job health; ';
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
