-- my_verification_progress (migration 20261203140000): own states only, pending/failed/expired shown honestly,
-- never another member's progress, no identity fields. Always rolls back. Every result must start with "ok".
do $$
declare
  a uuid := gen_random_uuid();
  b uuid := gen_random_uuid();
  r text := ''; t text; n bigint;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@progress.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[a, b]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a, b]) u;

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select string_agg(kind || '=' || state, ',' order by kind) into t from public.my_verification_progress();
  r := r || case when t = 'email=not_started,government_id=not_started,phone=not_started,selfie=not_started'
    then 'ok nothing is shown as done for a new member; ' else 'FAIL new member ' || coalesce(t, 'null') || '; ' end;

  reset role;
  insert into private.user_verifications (user_id, kind, status, provider, provider_ref)
    values (a, 'selfie', 'pending', 'test_vendor', 'ref-a-selfie'), (a, 'government_id', 'failed', 'test_vendor', 'ref-a-id'),
           (b, 'selfie', 'failed', 'test_vendor', 'ref-b-selfie');
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select string_agg(kind || '=' || state, ',' order by kind) into t from public.my_verification_progress();
  r := r || case when t = 'email=not_started,government_id=failed,phone=not_started,selfie=pending'
    then 'ok pending and failed vendor checks are shown as such; ' else 'FAIL states ' || coalesce(t, 'null') || '; ' end;
  select count(*) into n from public.my_verification_progress();
  r := r || case when n = 4 then 'ok only the member''s own four rows; ' else 'FAIL rows ' || n || '; ' end;

  reset role;
  update private.user_verifications set status = 'verified', verified_at = now() - interval '2 years',
    expires_at = now() - interval '1 day' where user_id = a and kind = 'selfie';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  select state into t from public.my_verification_progress() where kind = 'selfie';
  r := r || case when t = 'expired' then 'ok an expired check is not shown as verified; ' else 'FAIL expired ' || coalesce(t, 'null') || '; ' end;

  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  select state into t from public.my_verification_progress() where kind = 'selfie';
  r := r || case when t = 'failed' then 'ok each member sees only their own state; ' else 'FAIL other ' || coalesce(t, 'null') || '; ' end;

  set local role anon;
  begin
    perform public.my_verification_progress();
    r := r || 'FAIL anon read progress; ';
  exception when insufficient_privilege then r := r || 'ok signed-out callers cannot read progress; ';
  end;
  reset role;

  select count(*) into n from information_schema.routines rt
    join information_schema.parameters p on p.specific_name = rt.specific_name
    where rt.routine_name = 'my_verification_progress' and p.parameter_mode = 'OUT'
      and p.parameter_name in ('provider', 'provider_ref', 'id_last4', 'verified_gender', 'adult');
  r := r || case when n = 0 then 'ok no identity fields are returned; ' else 'FAIL identity fields ' || n || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
