-- Contact guard on marketplace chat, reviews and live-room chat (migration 20261212090000). Always rolls back.
-- Every result must start with "ok". The cases come from apps/web/src/contactGuardChannelsCases.json, which the web
-- and Android tests also run through the apps' own pre-send check, so all three clients refuse the same things.
do $$
declare
  mb uuid := gen_random_uuid();   -- member
  cm uuid := gen_random_uuid();   -- companion
  vw uuid := gen_random_uuid();   -- live-room viewer
  cr uuid := gen_random_uuid();   -- live-room host
  att uuid := gen_random_uuid();  -- signed-in member who is in neither conversation and claims to be someone else
  cv uuid; st uuid; bk uuid; bk2 uuid; rid uuid; legacy uuid; cat text;
  r text := ''; bad text; e record; det text; msg text; i int; n int;
  a_state text; a_msg text; a_det text; a_hint text; b_state text; b_msg text; b_det text; b_hint text; snap text;
begin
  insert into auth.users (id, email, aud, role, instance_id)
  select u, u::text || '@channels.test', 'authenticated', 'authenticated', '00000000-0000-0000-0000-000000000000'
  from unnest(array[mb, cm, vw, cr, att]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[mb, cm, vw, cr, att]) u;
  insert into public.companion_profiles (user_id, headline, city, status) values (cm, 'Friendly city guide', 'Pune', 'approved');
  insert into public.conversations (member_id, companion_id) values (mb, cm) returning id into cv;
  insert into public.live_providers (key, name, api_endpoint, credential_env, integration_status, permitted_categories,
                                     contract_status, terms_reviewed_at)
  select 'livekit', 'LiveKit', 'wss://example.livekit.cloud', 'LIVEKIT', 'testing', array_agg(key), 'negotiating', now()
  from public.content_categories where available
  on conflict (key) do update set integration_status = 'testing';
  select key into cat from public.content_categories where available limit 1;
  insert into public.creators (user_id, stage_name, country_code, categories, status)
  values (cr, 'Host Name', 'IN', array[cat], 'approved');
  insert into public.live_streams (creator_id, provider_key, title, category, status, started_at)
  values (cr, 'livekit', 'Evening music', cat, 'live', now()) returning id into st;
  -- Two completed bookings to review. Test scaffolding only: written with triggers off so no booking flow is needed;
  -- every check on reviews below runs with triggers on.
  perform set_config('session_replication_role', 'replica', true);
  insert into public.bookings (member_id, companion_id, category, service_title, pricing, starts_at, ends_at, timezone,
    price_inr, commission_pct, meeting_point, cancellation_policy, status, completed_at)
  values (mb, cm, 'coffee', 'Coffee walk', 'hourly', now() - interval '3 hours', now() - interval '1 hour', 'Asia/Kolkata',
          800, 0, 'Cafe Goodluck', 'Free until 24 hours before', 'completed', now() - interval '30 minutes')
  returning id into bk;
  insert into public.bookings (member_id, companion_id, category, service_title, pricing, starts_at, ends_at, timezone,
    price_inr, commission_pct, meeting_point, cancellation_policy, status, completed_at)
  values (mb, cm, 'coffee', 'Coffee walk', 'hourly', now() - interval '6 hours', now() - interval '4 hours', 'Asia/Kolkata',
          800, 0, 'Cafe Goodluck', 'Free until 24 hours before', 'completed', now() - interval '3 hours')
  returning id into bk2;
  perform set_config('session_replication_role', 'origin', true);

  -- ===== One message or comment: refused on every channel, with the guard's own error =====
  bad := '';
  n := 0;
  for e in select * from (values
/*@SINGLE_BLOCK@*/
  ) as x(t, k) loop
    n := n + 1;
    begin
      insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, e.t);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then bad := bad || format('[chat accepted "%s"] ', e.t);
      when check_violation then
      get stacked diagnostics det = pg_exception_detail;
      if det is distinct from 'contact:' || e.k then bad := bad || format('[chat "%s": %s, expected contact:%s] ', e.t, det, e.k); end if;
    end;
    begin
      insert into public.reviews (booking_id, reviewer_id, companion_id, rating, comment) values (bk, mb, cm, 5, e.t);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then bad := bad || format('[review accepted "%s"] ', e.t);
      when check_violation then
      get stacked diagnostics det = pg_exception_detail;
      if det is distinct from 'contact:' || e.k then bad := bad || format('[review "%s": %s, expected contact:%s] ', e.t, det, e.k); end if;
    end;
    begin
      insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.t);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then bad := bad || format('[live accepted "%s"] ', e.t);
      when check_violation then
      get stacked diagnostics det = pg_exception_detail;
      if det is distinct from 'contact:' || e.k then bad := bad || format('[live "%s": %s, expected contact:%s] ', e.t, det, e.k); end if;
    end;
  end loop;
  r := r || case when bad = '' then format('ok %s phone, split, WhatsApp and payment texts refused on chat, reviews and live chat; ', n)
                 else 'FAIL single ' || bad || '; ' end;

  -- ===== Ordinary messages are accepted on every channel =====
  bad := '';
  n := 0;
  for e in select * from (values
/*@SINGLE_ALLOW@*/
  ) as x(t) loop
    n := n + 1;
    begin
      insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, e.t);
      insert into public.reviews (booking_id, reviewer_id, companion_id, rating, comment) values (bk, mb, cm, 5, e.t);
      insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.t);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then
        get stacked diagnostics msg = message_text, det = pg_exception_detail;
        bad := bad || format('["%s" refused: %s %s] ', e.t, msg, det);
    end;
  end loop;
  r := r || case when bad = '' then format('ok %s ordinary texts accepted on chat, reviews and live chat; ', n)
                 else 'FAIL allow ' || bad || '; ' end;

  -- ===== Strict policy on reviews and live chat (decision of 2026-12-12) =====
  -- Legitimate texts that strict checking still refuses, and usernames named with an app that non-strict checking
  -- would let into a review. Reviews stay strict so the second list stays refused.
  bad := '';
  n := 0;
  for e in select * from (values
/*@STRICT_POLICY@*/
  ) as x(surface, t, k) loop
    n := n + 1;
    begin
      if e.surface = 'review' then
        insert into public.reviews (booking_id, reviewer_id, companion_id, rating, comment) values (bk, mb, cm, 5, e.t);
      else
        insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.t);
      end if;
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then bad := bad || format('[%s accepted "%s"] ', e.surface, e.t);
      when check_violation then
        get stacked diagnostics det = pg_exception_detail;
        if det is distinct from 'contact:' || e.k then bad := bad || format('[%s "%s": %s] ', e.surface, e.t, det); end if;
    end;
  end loop;
  r := r || case when bad = '' then format('ok %s texts refused under the strict policy for reviews and live chat; ', n)
                 else 'FAIL strict policy ' || bad || '; ' end;

  -- ===== Contact details split across the sender's own recent messages (both chats) =====
  bad := '';
  n := 0;
  for e in select * from (values
/*@SPLIT_BLOCK@*/
  ) as x(prior, nxt, k) loop
    n := n + 1;
    begin
      for i in 1 .. cardinality(e.prior) loop
        insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, e.prior[i]);
        insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.prior[i]);
      end loop;
      begin
        insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, e.nxt);
        raise exception using errcode = 'P0099';
      exception
        when sqlstate 'P0099' then bad := bad || format('[chat accepted %s + "%s"] ', e.prior, e.nxt);
        when check_violation then
        get stacked diagnostics det = pg_exception_detail;
        if det is distinct from 'contact:' || e.k then bad := bad || format('[chat %s + "%s": %s] ', e.prior, e.nxt, det); end if;
      end;
      begin
        insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.nxt);
        raise exception using errcode = 'P0099';
      exception
        when sqlstate 'P0099' then bad := bad || format('[live accepted %s + "%s"] ', e.prior, e.nxt);
        when check_violation then
        get stacked diagnostics det = pg_exception_detail;
        if det is distinct from 'contact:' || e.k then bad := bad || format('[live %s + "%s": %s] ', e.prior, e.nxt, det); end if;
      end;
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then
        get stacked diagnostics msg = message_text;
        bad := bad || format('[setup %s: %s] ', e.prior, msg);
    end;
  end loop;
  r := r || case when bad = '' then format('ok %s contact details split across messages refused on chat and live chat; ', n)
                 else 'FAIL split ' || bad || '; ' end;

  bad := '';
  n := 0;
  for e in select * from (values
/*@SPLIT_ALLOW@*/
  ) as x(prior, nxt) loop
    n := n + 1;
    begin
      for i in 1 .. cardinality(e.prior) loop
        insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, e.prior[i]);
        insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.prior[i]);
      end loop;
      insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, e.nxt);
      insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, e.nxt);
      raise exception using errcode = 'P0099';
    exception
      when sqlstate 'P0099' then null;
      when others then
        get stacked diagnostics msg = message_text;
        bad := bad || format('[%s + "%s" refused: %s] ', e.prior, e.nxt, msg);
    end;
  end loop;
  r := r || case when bad = '' then format('ok %s ordinary message runs accepted on chat and live chat; ', n)
                 else 'FAIL split allow ' || bad || '; ' end;

  -- ===== The split window: someone else replying does not reset it; other senders and old messages do not count =====
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '98765');
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, cm, 'see you soon');
    begin
      insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
      r := r || 'FAIL chat split around a reply accepted; ';
    exception when check_violation then r := r || 'ok chat: a reply in between does not hide a split number; ';
    end;
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '98765');
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, cr, 'welcome all');
    begin
      insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '43210');
      r := r || 'FAIL live split around a reply accepted; ';
    exception when check_violation then r := r || 'ok live chat: other messages in between do not hide a split number; ';
    end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, cm, '98765');
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, cr, '98765');
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '43210');
    r := r || 'ok another person''s numbers are never joined with yours; ';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then get stacked diagnostics msg = message_text; r := r || 'FAIL other sender joined: ' || msg || '; ';
  end;
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '98765');
    update public.conversation_messages set created_at = now() - interval '20 minutes' where conversation_id = cv and body = '98765';
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '98765');
    update public.live_chat_messages set created_at = now() - interval '20 minutes' where stream_id = st and body = '98765';
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '43210');
    r := r || 'ok messages older than 15 minutes are not joined; ';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then get stacked diagnostics msg = message_text; r := r || 'FAIL old message joined: ' || msg || '; ';
  end;

  -- ===== The stored order is the checked order =====
  -- Clients cannot write created_at on either chat (column grants); its default, now(), is the transaction's start,
  -- which can be earlier than a message checked before it. The triggers set the time instead, after every stored one.
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'First');
    insert into public.conversation_messages (conversation_id, sender_id, body, created_at)
      values (cv, mb, 'Second', now() - interval '1 day');
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, 'First');
    insert into public.live_chat_messages (stream_id, sender_id, body, created_at)
      values (st, vw, 'Second', now() - interval '1 day');
    r := r || case when (select array_agg(body order by created_at) from public.conversation_messages where conversation_id = cv)
                        = array['First', 'Second']
                    and (select array_agg(body order by created_at) from public.live_chat_messages where stream_id = st)
                        = array['First', 'Second']
                    and (select min(created_at) from public.live_chat_messages where stream_id = st) >= now()
                   then 'ok chat and live chat messages are stored in the order they were checked; '
                   else 'FAIL stored order differs from checked order; ' end;
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then
      get stacked diagnostics msg = message_text;
      r := r || 'FAIL ordering: ' || msg || '; ';
  end;

  -- ===== Edits: a changed text is checked, an unchanged one never is =====
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'See you at the cafe') returning id into rid;
    begin
      update public.conversation_messages set body = 'call me on 98765 43210' where id = rid;
      r := r || 'FAIL chat edit accepted; ';
    exception when check_violation then r := r || 'ok chat: editing a message into a phone number is refused; ';
    end;
    insert into public.reviews (booking_id, reviewer_id, companion_id, rating, comment) values (bk, mb, cm, 5, 'Lovely walk') returning id into rid;
    begin
      update public.reviews set comment = 'whatsapp me' where id = rid;
      r := r || 'FAIL review edit accepted; ';
    exception when check_violation then r := r || 'ok reviews: editing a comment into a WhatsApp request is refused; ';
    end;
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, 'Lovely song') returning id into rid;
    begin
      update public.live_chat_messages set body = 'pay me directly on gpay' where id = rid;
      r := r || 'FAIL live edit accepted; ';
    exception when check_violation then r := r || 'ok live chat: editing a message into a payment app is refused; ';
    end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  -- Rows written before the migration are never rechecked: reading, moderating and hiding them still works.
  begin
    perform set_config('session_replication_role', 'replica', true);
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, cm, 'old: call 98765 43210') returning id into legacy;
    insert into public.reviews (booking_id, reviewer_id, companion_id, rating, comment) values (bk, mb, cm, 4, 'old: whatsapp me') returning id into rid;
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, 'old: pay me on gpay');
    perform set_config('session_replication_role', 'origin', true);
    update public.conversation_messages set read_at = now() where id = legacy;
    update public.reviews set status = 'hidden' where id = rid;
    update public.live_chat_messages set hidden_at = now(), hidden_by = cr where stream_id = st and body = 'old: pay me on gpay';
    r := r || 'ok older rows can still be marked read, moderated and hidden; ';
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then null;
    when others then
      get stacked diagnostics msg = message_text;
      perform set_config('session_replication_role', 'origin', true);
      r := r || 'FAIL legacy rows: ' || msg || '; ';
  end;

  -- ===== Through the apps' own paths, as the signed-in user =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'message me on WhatsApp');
    r := r || 'FAIL member sent WhatsApp request; ';
  exception when check_violation then
    get stacked diagnostics det = pg_exception_detail;
    r := r || case when det = 'contact:app' then 'ok member''s marketplace message with WhatsApp is refused; ' else 'FAIL detail ' || coalesce(det, 'null') || '; ' end;
  end;
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'Is Saturday at 5 pm fine?');
  begin
    perform public.review_create(bk2, 5, 'Lovely. Call me on 98765 43210 next time');
    raise exception using errcode = 'P0099';
  exception
    when sqlstate 'P0099' then r := r || 'FAIL review_create accepted a number; ';
    when check_violation then
    get stacked diagnostics det = pg_exception_detail;
    r := r || case when det = 'contact:phone' then 'ok review_create refuses a phone number; ' else 'FAIL detail ' || coalesce(det, 'null') || '; ' end;
  end;
  rid := public.review_create(bk2, 5, 'Great conversation and a lovely walk around the lake');
  r := r || case when rid is not null then 'ok review_create accepts an ordinary review; ' else 'FAIL review_create; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', vw, 'role', 'authenticated')::text, true);
  begin
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, 'pay via phonepe instead of the app');
    r := r || 'FAIL viewer sent payment instruction; ';
  exception when check_violation then
    get stacked diagnostics det = pg_exception_detail;
    r := r || case when det = 'contact:app' then 'ok viewer''s live chat payment instruction is refused; ' else 'FAIL detail ' || coalesce(det, 'null') || '; ' end;
  end;
  insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, 'Lovely song, thank you');
  r := r || 'ok viewer''s ordinary live chat message is posted; ';
  reset role;

  -- ===== A signed-in user who claims another sender learns nothing =====
  -- The split check runs before row-level security. It must judge only the signed-in user's own messages, so a
  -- spoofed sender_id gets the same authorization failure whether or not the guess would complete the victim's
  -- private message, and the victim's messages and their times are unchanged. (One connection cannot see an advisory
  -- lock: that outsiders never take or wait on it is tested with two connections by scripts/test-db-concurrency.sh #19.)
  perform set_config('request.jwt.claims', '', true);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '98765');
  insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '98765');
  update public.live_chat_messages set hidden_at = now(), hidden_by = cr where stream_id = st and body = '98765';
  -- The host blocks the attacker, so the attacker is not an allowed viewer of the room either.
  insert into public.blocks (blocker_id, blocked_id) values (cr, att);
  select string_agg(id::text || '@' || created_at::text, ',' order by id) into snap
    from (select id, created_at from public.conversation_messages where conversation_id = cv
          union all select id, created_at from public.live_chat_messages where stream_id = st) x;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', att, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
  exception when others then get stacked diagnostics a_state = returned_sqlstate, a_msg = message_text, a_det = pg_exception_detail, a_hint = pg_exception_hint;
  end;
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'hello there');
  exception when others then get stacked diagnostics b_state = returned_sqlstate, b_msg = message_text, b_det = pg_exception_detail, b_hint = pg_exception_hint;
  end;
  r := r || case when a_state = '42501' and b_state = '42501' and a_msg = b_msg
                  and a_det is not distinct from b_det and a_hint is not distinct from b_hint
                 then 'ok chat: a spoofed sender gets the same 42501 for a contact-completing and a neutral guess; '
                 else format('FAIL chat spoof oracle: completing %s %s / neutral %s %s; ', a_state, coalesce(a_det, ''), b_state, coalesce(b_det, '')) end;
  a_state := null; b_state := null; a_msg := null; b_msg := null; a_det := null; b_det := null; a_hint := null; b_hint := null;
  begin
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '43210');
  exception when others then get stacked diagnostics a_state = returned_sqlstate, a_msg = message_text, a_det = pg_exception_detail, a_hint = pg_exception_hint;
  end;
  begin
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, 'hello there');
  exception when others then get stacked diagnostics b_state = returned_sqlstate, b_msg = message_text, b_det = pg_exception_detail, b_hint = pg_exception_hint;
  end;
  r := r || case when a_state = '42501' and b_state = '42501' and a_msg = b_msg
                  and a_det is not distinct from b_det and a_hint is not distinct from b_hint
                 then 'ok live chat: a spoofed sender gets the same 42501 for a guess about a hidden message and a neutral one; '
                 else format('FAIL live spoof oracle: completing %s %s / neutral %s %s; ', a_state, coalesce(a_det, ''), b_state, coalesce(b_det, '')) end;
  -- An outsider writing as themselves: the same 42501 for every text, in a conversation they are not in and a room
  -- they are not allowed in.
  a_state := null; b_state := null; a_msg := null; b_msg := null; a_det := null; b_det := null; a_hint := null; b_hint := null;
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, att, '43210');
  exception when others then get stacked diagnostics a_state = returned_sqlstate, a_msg = message_text, a_det = pg_exception_detail, a_hint = pg_exception_hint;
  end;
  begin
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, att, '43210');
  exception when others then get stacked diagnostics b_state = returned_sqlstate, b_msg = message_text, b_det = pg_exception_detail, b_hint = pg_exception_hint;
  end;
  r := r || case when a_state = '42501' and b_state = '42501' and coalesce(a_det, '') = '' and coalesce(b_det, '') = '' and coalesce(a_hint, '') = '' and coalesce(b_hint, '') = ''
                 then 'ok an outsider writing as themselves gets 42501 in a conversation and a room they are not in; '
                 else format('FAIL outsider: chat %s %s / live %s %s; ', a_state, coalesce(a_det, ''), b_state, coalesce(b_det, '')) end;
  reset role;
  perform set_config('request.jwt.claims', '', true);
  r := r || case when snap = (select string_agg(id::text || '@' || created_at::text, ',' order by id)
                              from (select id, created_at from public.conversation_messages where conversation_id = cv
                                    union all select id, created_at from public.live_chat_messages where stream_id = st) x)
                 then 'ok spoofed attempts leave the victim''s messages and their times unchanged; '
                 else 'FAIL victim rows changed; ' end;
  -- The real senders, signed in, are still checked across their own messages.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
    r := r || 'FAIL signed-in member completed a split number; ';
  exception when check_violation then
    get stacked diagnostics det = pg_exception_detail;
    r := r || case when det = 'contact:phone' then 'ok signed-in member: a split number is refused; ' else 'FAIL detail ' || coalesce(det, 'null') || '; ' end;
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', vw, 'role', 'authenticated')::text, true);
  begin
    insert into public.live_chat_messages (stream_id, sender_id, body) values (st, vw, '43210');
    r := r || 'FAIL signed-in viewer completed a split number; ';
  exception when check_violation then
    get stacked diagnostics det = pg_exception_detail;
    r := r || case when det = 'contact:phone' then 'ok signed-in viewer: a split number is refused (own hidden message counts); ' else 'FAIL detail ' || coalesce(det, 'null') || '; ' end;
  end;
  reset role;
  -- Trusted server-side writers (no signed-in user) are checked as the sender they write for.
  perform set_config('request.jwt.claims', '', true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
    r := r || 'FAIL server writer completed a split number; ';
  exception when check_violation then r := r || 'ok server-side writer: a split number is still refused; ';
  end;
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'See you at the gate');
  r := r || 'ok server-side writer: an ordinary message is stored; ';

  -- ===== The new functions are internal =====
  select count(*) into n from pg_trigger t join pg_class c on c.oid = t.tgrelid
  where not t.tgisinternal and c.relname in ('conversation_messages', 'reviews', 'live_chat_messages')
    and t.tgname in ('reject_contact_info', 'reject_split_contact');
  r := r || case when n = 5 then 'ok five contact triggers on the three channels; ' else format('FAIL %s contact triggers; ', n) end;
  r := r || case when to_regprocedure('private.reject_channel_contact()') is null
                    or to_regprocedure('private.reject_channel_split_contact()') is null
                 then 'FAIL trigger functions missing; '
                 when not has_function_privilege('authenticated', 'private.reject_channel_contact()', 'execute')
                  and not has_function_privilege('anon', 'private.reject_channel_contact()', 'execute')
                  and not has_function_privilege('authenticated', 'private.reject_channel_split_contact()', 'execute')
                  and not has_function_privilege('anon', 'private.reject_channel_split_contact()', 'execute')
                 then 'ok the trigger functions cannot be called by clients; ' else 'FAIL trigger function privileges; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end;
$$;
