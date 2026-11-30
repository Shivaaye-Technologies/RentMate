-- Account switching must atomically transfer endpoint ownership without exposing another user's device.
-- Exercises the real RLS policies and SECURITY DEFINER RPC under authenticated JWT claims.
begin;
insert into auth.users (id, email, aud, role) values
  ('a1111111-0000-4000-8000-000000000001', 'push-a@test.invalid', 'authenticated', 'authenticated'),
  ('b1111111-0000-4000-8000-000000000002', 'push-b@test.invalid', 'authenticated', 'authenticated');
set local role authenticated;
select set_config('request.jwt.claims', '{"sub":"a1111111-0000-4000-8000-000000000001","role":"authenticated"}', true);
select public.register_push_device('android', 'ExponentPushToken[abcdefghijklmnopqrstuv]', null);
select public.register_push_device('web', null, '{"endpoint":"https://push.example.test/send/account-switch-endpoint","keys":{"p256dh":"abcdefghijklmnopqrstuvwx","auth":"abcdefghijklmnop"}}');
select set_config('request.jwt.claims', '{"sub":"b1111111-0000-4000-8000-000000000002","role":"authenticated"}', true);
select public.register_push_device('android', 'ExponentPushToken[abcdefghijklmnopqrstuv]', null);
select public.register_push_device('web', null, '{"endpoint":"https://push.example.test/send/account-switch-endpoint","keys":{"p256dh":"abcdefghijklmnopqrstuvwx","auth":"abcdefghijklmnop"}}');
select set_config('request.jwt.claims', '{"sub":"a1111111-0000-4000-8000-000000000001","role":"authenticated"}', true);
do $$
declare n int; r text := '';
begin
  select count(*) into n from public.push_devices;
  r := r || case when n = 0 then 'ok previous account cannot read transferred Android or web endpoints; '
                 else 'FAIL previous account can read ' || n || ' transferred devices; ' end;
  delete from public.push_devices;
  get diagnostics n = row_count;
  r := r || case when n = 0 then 'ok previous account cannot delete transferred endpoints; '
                 else 'FAIL previous account deleted ' || n || ' transferred devices; ' end;
  perform set_config('request.jwt.claims', '{"sub":"b1111111-0000-4000-8000-000000000002","role":"authenticated"}', true);
  select count(*) into n from public.push_devices;
  r := r || case when n = 2 then 'ok new account owns both transferred endpoints; '
                 else 'FAIL new account owns ' || n || ' endpoints instead of 2; ' end;
  delete from public.push_devices where platform = 'android';
  get diagnostics n = row_count;
  r := r || case when n = 1 then 'ok new account can remove its Android endpoint on logout; '
                 else 'FAIL new account removed ' || n || ' Android endpoints; ' end;
  delete from public.push_devices where platform = 'web';
  get diagnostics n = row_count;
  r := r || case when n = 1 then 'ok new account can remove its browser endpoint on logout; '
                 else 'FAIL new account removed ' || n || ' browser endpoints; ' end;
  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
rollback;
