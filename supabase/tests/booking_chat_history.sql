-- Booking chat history pages (migration 20261203160000): one contract for the website and Android.
-- Always rolls back. Every result must start with "ok".
do $$
declare
  adm uuid := gen_random_uuid();
  cm uuid := gen_random_uuid();
  mb uuid := gen_random_uuid();
  stranger uuid := gen_random_uuid();
  r text := ''; n bigint; t text; svc uuid; b1 uuid; b2 uuid; base timestamptz;
  cur_t timestamptz; cur_id uuid; seen uuid[] := '{}'; pages int := 0; got int; total int; ok_order boolean; page_ok boolean;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@history.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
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
  perform public.admin_grant_sandbox_tokens(mb, 1000, 'history-grant-1');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_services (companion_id, category, title, pricing, price_inr, price_tokens, min_minutes, max_minutes)
    values (cm, 'coffee', 'Coffee and conversation', 'hourly', 900, 120, 60, 180) returning id into svc;
  insert into public.companion_availability (companion_id, weekday, start_minute, end_minute)
    select cm, d, 0, 1440 from generate_series(0, 6) d;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  b1 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '3 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'history-b1-000001');
  b2 := public.booking_request_with_tokens(svc, (date_trunc('day', now() at time zone 'Asia/Kolkata') + interval '4 days 12 hours') at time zone 'Asia/Kolkata', 60, 'Cafe', '', 'history-b2-000001');

  -- 237 earlier messages, in pairs that share a timestamp (as a booking and its notice do). Written directly, as
  -- history, so the 20-per-minute send limit does not apply to this setup.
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

  -- ===== The newest page =====
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  select count(*) into got from public.booking_messages_page(b1, null, null, 50);
  select body into t from public.booking_messages_page(b1, null, null, 1);
  r := r || case when got = 50 and t like 'Booking requested%' then 'ok the first page is the newest 50, newest first; '
    else 'FAIL first page ' || got || ' ' || coalesce(t, 'null') || '; ' end;

  -- ===== Paging back to the start: every message exactly once, in order =====
  cur_t := null; cur_id := null; ok_order := true;
  loop
    pages := pages + 1;
    select count(*) into got from public.booking_messages_page(b1, cur_t, cur_id, 50);
    exit when got = 0;
    select coalesce(bool_and(x.ok), true) into page_ok from (
      select (lag(p.created_at) over w, lag(p.id) over w) is null
             or (p.created_at, p.id) < (lag(p.created_at) over w, lag(p.id) over w) as ok
      from public.booking_messages_page(b1, cur_t, cur_id, 50) p
      window w as (order by p.created_at desc, p.id desc)) x;
    ok_order := ok_order and page_ok;
    seen := seen || array(select p.id from public.booking_messages_page(b1, cur_t, cur_id, 50) p);
    select p.created_at, p.id into cur_t, cur_id
      from public.booking_messages_page(b1, cur_t, cur_id, 50) p order by p.created_at, p.id limit 1;
    exit when pages > 20;
  end loop;
  r := r || case when cardinality(seen) = total and (select count(distinct x) from unnest(seen) x) = total
                      and ok_order and pages = ceil(total / 50.0)::int + 1
    then format('ok %s messages over %s pages, none skipped or repeated, ties included; ', total, pages - 1)
    else format('FAIL paging: %s of %s, distinct %s, ordered %s, pages %s; ', cardinality(seen), total,
                (select count(distinct x) from unnest(seen) x), ok_order, pages) end;

  -- ===== Page sizes are bounded =====
  select count(*) into got from public.booking_messages_page(b1, null, null, 1000);
  r := r || case when got = 100 then 'ok a page never exceeds 100; ' else 'FAIL max page ' || got || '; ' end;
  select count(*) into got from public.booking_messages_page(b1, null, null, 0);
  r := r || case when got = 1 then 'ok a page is at least 1; ' else 'FAIL min page ' || got || '; ' end;

  -- ===== A half cursor is refused, not silently ignored =====
  begin
    perform public.booking_messages_page(b1, now(), null, 50);
    r := r || 'FAIL half cursor accepted; ';
  exception when invalid_parameter_value then r := r || 'ok a cursor needs both created_at and id; ';
  end;

  -- ===== Only this booking, only its participants =====
  select count(*) into n from public.booking_messages_page(b1, null, null, 100) where booking_id <> b1;
  r := r || case when n = 0 then 'ok pages never mix bookings; ' else 'FAIL mixed bookings; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', stranger, 'role', 'authenticated')::text, true);
  select count(*) into n from public.booking_messages_page(b1, null, null, 100);
  r := r || case when n = 0 then 'ok a stranger gets no messages; ' else 'FAIL stranger read ' || n || '; ' end;
  reset role;
  select count(*) into n from pg_proc p join pg_namespace s on s.oid = p.pronamespace
   where s.nspname = 'public' and p.proname = 'booking_messages_page' and not p.prosecdef
     and not has_function_privilege('anon', p.oid, 'execute');
  r := r || case when n = 1 then 'ok it runs as the caller (RLS applies) and anon cannot call it; ' else 'FAIL function security; ' end;

  -- ===== A new message is the newest on the next first page, whichever client sent it =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  insert into public.booking_messages (booking_id, body) values (b1, 'See you at the gate');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  -- In this one-transaction test the new message and the booking's notice share now(), so they tie on time and
  -- the id decides which is first; between real transactions the new message is strictly the newest.
  select count(*) into n from public.booking_messages_page(b1, null, null, 2) where body = 'See you at the gate';
  r := r || case when n = 1 then 'ok a new message is on the newest page for the other participant; '
    else 'FAIL newest page lacks the new message; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
