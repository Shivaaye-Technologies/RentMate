-- Booking chat catch-up (migration 20261203190000): newer-than pages for both apps. Always rolls back.
-- Every result must start with "ok".
do $$
declare
  adm uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  r text := ''; n bigint; t text; svc uuid; b1 uuid; b2 uuid; base timestamptz; total int;
  cur_t timestamptz; cur_id uuid; seen uuid[] := '{}'; pages int := 0; got int; ordered boolean := true; page_ok boolean;
  newest_t timestamptz; newest_id uuid;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@catchup.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[adm, cm, mb, stranger]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max, is_tester)
  select u, 'Member', 30, 'friendship', 18, 60, true from unnest(array[adm, cm, mb, stranger]) u;
  insert into private.user_roles (user_id, role) values (adm, 'admin');

  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, city, area) values (cm, 'Friendly city guide', 'Delhi', 'Saket');
  perform set_config('request.jwt.claims', json_build_object('sub', adm, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'checked');
  perform public.admin_set_booking_token_sandbox(true);
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'catchup-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'catchup-b1-000001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'catchup-b2-000001');

  -- 237 earlier messages in pairs sharing a timestamp, written directly as history (no send-rate limit).
  reset role;
  base := now() - interval '2 days';
  set local session_replication_role = replica;
  insert into public.booking_messages (id, booking_id, sender_id, kind, body, created_at)
  select gen_random_uuid(), b1, case when i % 2 = 0 then mb else cm end, 'text', 'message ' || i,
         base + make_interval(secs => (i / 2) * 7)
  from generate_series(1, 237) i;
  insert into public.booking_messages (booking_id, sender_id, kind, body, created_at)
  select b2, mb, 'text', 'other booking ' || i, base + make_interval(secs => i) from generate_series(1, 30) i;
  set local session_replication_role = origin;
  select count(*) into total from public.booking_messages where booking_id = b1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);

  -- ===== Catching up from before the first message reaches every message once, oldest first, ties included =====
  cur_t := base - interval '1 day'; cur_id := '00000000-0000-0000-0000-000000000000';
  loop
    pages := pages + 1;
    select count(*) into got from public.booking_messages_after(b1, cur_t, cur_id, 50);
    exit when got = 0 or pages > 20;
    select coalesce(bool_and(x.ok), true) into page_ok from (
      select (lag(p.created_at) over w, lag(p.id) over w) is null
             or (p.created_at, p.id) > (lag(p.created_at) over w, lag(p.id) over w) as ok
      from public.booking_messages_after(b1, cur_t, cur_id, 50) p
      window w as (order by p.created_at, p.id)) x;
    ordered := ordered and page_ok;
    seen := seen || array(select p.id from public.booking_messages_after(b1, cur_t, cur_id, 50) p);
    select p.created_at, p.id into cur_t, cur_id
      from public.booking_messages_after(b1, cur_t, cur_id, 50) p order by p.created_at desc, p.id desc limit 1;
  end loop;
  r := r || case when cardinality(seen) = total and (select count(distinct x) from unnest(seen) x) = total and ordered
    then format('ok %s messages caught up in order, none skipped or repeated; ', total)
    else format('FAIL catch-up: %s of %s, distinct %s, ordered %s; ', cardinality(seen), total,
                (select count(distinct x) from unnest(seen) x), ordered) end;

  -- ===== Strictly after the cursor; nothing after the newest =====
  select p.created_at, p.id into newest_t, newest_id from public.booking_messages_page(b1, null, null, 1) p;
  select count(*) into n from public.booking_messages_after(b1, newest_t, newest_id, 100);
  r := r || case when n = 0 then 'ok nothing is newer than the newest message; ' else 'FAIL after newest ' || n || '; ' end;
  -- Shared timestamps: from the first of a tied pair, the second is returned; from the second, not the first.
  select count(*) into n from (
    select a.id from public.booking_messages a join public.booking_messages b
      on a.booking_id = b1 and b.booking_id = b1 and a.created_at = b.created_at and a.id < b.id
    where exists (select 1 from public.booking_messages_after(b1, a.created_at, a.id, 1) x where x.id = b.id)
      and not exists (select 1 from public.booking_messages_after(b1, b.created_at, b.id, 100) x where x.id = a.id)
  ) q;
  r := r || case when n > 0 then format('ok ties are ordered by id (%s tied pairs checked); ', n) else 'FAIL tie order; ' end;

  -- ===== The two functions agree: the newest page and a catch-up from just before it return the same rows =====
  select string_agg(id::text, ',' order by created_at, id) into t from public.booking_messages_page(b1, null, null, 10);
  select p.created_at, p.id into cur_t, cur_id from public.booking_messages_page(b1, null, null, 11) p
    order by p.created_at, p.id limit 1;
  r := r || case when t = (select string_agg(id::text, ',' order by created_at, id)
                           from public.booking_messages_after(b1, cur_t, cur_id, 10))
    then 'ok newer-than and older-than pages use the same order; ' else 'FAIL the two orders differ; ' end;

  -- ===== Bounds and refusals =====
  select count(*) into got from public.booking_messages_after(b1, base - interval '1 day', '00000000-0000-0000-0000-000000000000', 1000);
  r := r || case when got = 100 then 'ok a catch-up page never exceeds 100; ' else 'FAIL max ' || got || '; ' end;
  select count(*) into got from public.booking_messages_after(b1, base - interval '1 day', '00000000-0000-0000-0000-000000000000', 0);
  r := r || case when got = 1 then 'ok a catch-up page is at least 1; ' else 'FAIL min ' || got || '; ' end;
  begin
    perform public.booking_messages_after(b1, null, null, 50);
    r := r || 'FAIL a missing cursor was accepted; ';
  exception when invalid_parameter_value then r := r || 'ok a catch-up needs a full cursor; ';
  end;
  begin
    perform public.booking_messages_after(b1, now(), null, 50);
    r := r || 'FAIL half cursor accepted; ';
  exception when invalid_parameter_value then r := r || 'ok a half cursor is refused; ';
  end;
  select count(*) into n from public.booking_messages_after(b1, base - interval '1 day', '00000000-0000-0000-0000-000000000000', 100)
    where booking_id <> b1;
  r := r || case when n = 0 then 'ok catch-up never mixes bookings; ' else 'FAIL mixed bookings; ' end;

  -- ===== Privacy =====
  perform set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  select count(*) into n from public.booking_messages_after(b1, base - interval '1 day', '00000000-0000-0000-0000-000000000000', 100);
  r := r || case when n = 0 then 'ok a stranger catches up on nothing; ' else 'FAIL stranger read ' || n || '; ' end;
  reset role;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = 'booking_messages_after' and not p.prosecdef
     and not has_function_privilege('anon', p.oid, 'execute') and has_function_privilege('authenticated', p.oid, 'execute');
  r := r || case when n = 1 then 'ok it runs as the caller (RLS applies) and anon cannot call it; ' else 'FAIL function security; ' end;

  -- ===== A message sent after the cursor is caught up by the other participant =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b1, 'Running five minutes late');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  -- The cursor is the newest message before this transaction: the new message and the booking's automatic notice were
  -- both written in this one test transaction, share now() exactly, and tie-break by random id, so a cursor at the
  -- notice would make this check depend on chance.
  select p.created_at, p.id into cur_t, cur_id from public.booking_messages_page(b1, null, null, 100) p
    where p.created_at < now() order by p.created_at desc, p.id desc limit 1;
  select count(*) into n from public.booking_messages_after(b1, cur_t, cur_id, 100) where body = 'Running five minutes late';
  r := r || case when n = 1 then 'ok a message sent after the cursor is caught up; ' else 'FAIL new message missed; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
