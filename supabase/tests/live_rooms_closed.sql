-- Live rooms closed (migration 20261212100000_live_rooms_closed.sql, task 1b). Always rolls back.
-- Every result must start with "ok". Proves on the final schema that signed-in users cannot create, join or take part
-- in live rooms by direct table access or by any function, that the database refuses live rooms even to its own checks,
-- that history is kept, and that ordinary voice and video calls, marketplace chat and reviews still work.
do $$
declare
  a uuid := gen_random_uuid();   -- caller
  b uuid := gen_random_uuid();   -- callee, matched with a
  cr uuid := gen_random_uuid();  -- approved creator with a stream that was live
  v uuid := gen_random_uuid();   -- viewer
  cm uuid := gen_random_uuid();  -- companion (marketplace)
  secret text := 'test-webhook-secret-0123456789abcdefghij';
  r text := ''; bad text := ''; n int; cat text; st uuid; sroom text; ses uuid; c1 uuid; croom text; cv uuid;
  bk uuid; js jsonb; probe text; arr text[]; psroom text;
  md uuid := gen_random_uuid();  -- moderator
  st2 uuid; ses2 uuid; cnt0 int;
begin
  insert into auth.users (id, email, aud, role)
  select u, u::text || '@closed.test', 'authenticated', 'authenticated' from unnest(array[a, b, cr, v, cm]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[a, b, cr, v, cm]) u;
  insert into public.likes (liker_id, liked_id) values (a, b), (b, a);
  insert into public.live_providers (key, name, api_endpoint, credential_env, integration_status, permitted_categories,
                                     contract_status, terms_reviewed_at)
  select 'livekit', 'LiveKit', 'wss://example.livekit.cloud', 'LIVEKIT', 'testing', array_agg(key), 'negotiating', now()
  from public.content_categories where available
  on conflict (key) do update set integration_status = 'testing';
  perform private.set_integration_secret('livekit_webhook', secret);
  select key into cat from public.content_categories where available limit 1;
  -- History from before the closure: an approved creator, a stream marked live, a private session and a chat message.
  insert into public.creators (user_id, stage_name, country_code, categories, status)
  values (cr, 'Host Name', 'IN', array[cat], 'approved');
  insert into public.live_streams (creator_id, provider_key, title, category, status, started_at)
  values (cr, 'livekit', 'Evening music', cat, 'live', now()) returning id, room_name into st, sroom;
  insert into public.private_sessions (creator_id, viewer_id, mode, category, requested_for, provider_key)
  values (cr, v, 'video', cat, now() + interval '1 day', 'livekit') returning id into ses;
  insert into public.live_chat_messages (stream_id, sender_id, body) values (st, v, 'Lovely song');

  -- ===== The database's own state =====
  r := r || case when (select emergency_stop from public.live_settings where id = 1)
                 then 'ok the emergency stop is on; ' else 'FAIL emergency stop off; ' end;
  r := r || case when 'emergency_stop' = any (private.broadcast_problems(st, cr))
                  and 'emergency_stop' = any (private.watch_problems(st, v, 'IN'))
                 then 'ok broadcasting and watching are refused by the database''s own checks; '
                 else 'FAIL live checks still pass; ' end;
  r := r || case when not private.room_allowed(sroom, cr) and not private.room_allowed(sroom, v)
                 then 'ok nobody, not even the host, is allowed in a live room; ' else 'FAIL live room allowed; ' end;
  -- Private-session rooms: an accepted session's two participants are refused while the stop is on, exactly like
  -- live-stream rooms; with the stop off they (and only they) are allowed, as before the closure.
  update public.private_sessions set status = 'accepted' where id = ses;
  select room_name into psroom from public.private_sessions where id = ses;
  r := r || case when not private.room_allowed(psroom, cr) and not private.room_allowed(psroom, v)
                  and not private.room_allowed(psroom, a)
                 then 'ok private-session rooms refuse both participants while the emergency stop is on; '
                 else 'FAIL private-session room allowed while stopped; ' end;
  js := public.live_webhook_ingest(secret, jsonb_build_object('event', 'participant_joined', 'id', 'EV_session_join',
          'room', jsonb_build_object('name', psroom), 'participant', jsonb_build_object('identity', v::text)));
  r := r || case when (js->>'kick')::boolean then 'ok LiveKit is told to remove anyone joining a private-session room; '
                 else 'FAIL private-session join not kicked; ' end;
  begin
    -- (Only the rollback can switch the stop off: it removes the guard trigger first, as done here.)
    alter table public.live_settings disable trigger live_settings_keep_stop;
    alter table public.live_settings disable trigger live_settings_keep_stop_after;
    update public.live_settings set emergency_stop = false where id = 1;
    r := r || case when private.room_allowed(psroom, cr) and private.room_allowed(psroom, v)
                    and not private.room_allowed(psroom, a)
                   then 'ok with the stop off only the two session participants are allowed, as before; '
                   else 'FAIL private-session room access with the stop off; ' end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  r := r || case when (select emergency_stop from public.live_settings where id = 1)
                  and not private.room_allowed(psroom, v)
                 then 'ok the stop is on again after that check; ' else 'FAIL stop state after the check; ' end;
  -- ===== The emergency stop cannot be switched off =====
  r := r || case when (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
                       where c.relname = 'live_settings'
                         and t.tgname in ('live_settings_keep_stop', 'live_settings_keep_row', 'live_settings_keep_stop_after')
                         and t.tgenabled = 'O') = 3
                 then 'ok the guard triggers on live settings are in place and enabled; '
                 else 'FAIL guard triggers missing or disabled; ' end;
  -- As the table owner (more than any client has): no update to off, no delete, no truncate.
  begin
    update public.live_settings set emergency_stop = false where id = 1;
    r := r || 'FAIL the table owner switched the stop off; ';
  exception when sqlstate '55000' then r := r || 'ok even the table owner cannot switch the stop off; ';
  end;
  begin
    delete from public.live_settings where id = 1;
    r := r || 'FAIL settings row deleted; ';
  exception when sqlstate '55000' then r := r || 'ok the settings row cannot be deleted; ';
  end;
  begin
    truncate public.live_settings;
    r := r || 'FAIL settings truncated; ';
  exception when sqlstate '55000' then r := r || 'ok the settings table cannot be truncated; ';
  end;
  -- A later-named BEFORE trigger (anyone with TRIGGER on the table could add one) that flips the stop off after the
  -- first check is caught by the check made after the row is written.
  begin
    create function public.zz_flip_stop() returns trigger language plpgsql as
      'begin new.emergency_stop := false; return new; end';
    create trigger zz_flip_stop before update on public.live_settings
      for each row execute function public.zz_flip_stop();
    begin
      update public.live_settings set emergency_stop = true where id = 1;
      r := r || 'FAIL a planted trigger switched the stop off; ';
    exception when sqlstate '55000' then
      r := r || 'ok a planted later trigger cannot switch the stop off either; ';
    end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  -- Other columns still change while the stop stays on.
  begin
    update public.live_settings set max_webrtc_viewers = max_webrtc_viewers + 1 where id = 1;
    r := r || case when (select emergency_stop from public.live_settings where id = 1)
                   then 'ok other settings can still change and the stop stays on; ' else 'FAIL stop changed; ' end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  -- As the service role (the API's key): it holds TRUNCATE by Supabase default privileges, and no UPDATE or DELETE.
  set local role service_role;
  bad := '';
  foreach probe in array array['update public.live_settings set emergency_stop = false where id = 1',
                               'delete from public.live_settings where id = 1'] loop
    begin
      execute probe;
      bad := bad || probe || ' | ';
    exception when sqlstate '55000' or insufficient_privilege then null;
    end;
  end loop;
  -- TRUNCATE is a privilege it really holds, so only the guard stops it.
  begin
    truncate public.live_settings;
    bad := bad || 'truncate | ';
  exception when sqlstate '55000' then null;
  end;
  reset role;
  r := r || case when bad = '' and (select emergency_stop from public.live_settings where id = 1)
                 then 'ok the service role cannot switch the stop off or delete the row, and its truncate is stopped by the guard; '
                 else 'FAIL service role: ' || bad || '; ' end;
  -- Through the function: callers without the role are refused first, whatever they ask.
  r := r || case when has_function_privilege('authenticated', 'public.admin_set_emergency_stop(boolean, text)', 'execute')
                  and not has_function_privilege('anon', 'public.admin_set_emergency_stop(boolean, text)', 'execute')
                  and not has_function_privilege('public', 'public.admin_set_emergency_stop(boolean, text)', 'execute')
                 then 'ok the emergency-stop function keeps its privileges (signed-in only, role checked inside); '
                 else 'FAIL emergency-stop function privileges changed; ' end;
  insert into auth.users (id, email, aud, role) values (md, md::text || '@closed.test', 'authenticated', 'authenticated');
  insert into private.user_roles (user_id, role) values (md, 'moderator');
  select count(*) into cnt0 from public.moderation_actions where action = 'emergency_stop_off';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true);
  bad := '';
  foreach probe in array array['select public.admin_set_emergency_stop(false, ''x'')',
                               'select public.admin_set_emergency_stop(true, ''x'')'] loop
    begin
      execute probe;
      bad := bad || probe || ' | ';
    exception when insufficient_privilege then null;
    end;
  end loop;
  r := r || case when bad = '' then 'ok a signed-in user without the moderator role cannot change the stop either way; '
                 else 'FAIL non-moderator: ' || bad || '; ' end;
  reset role;
  -- A moderator cannot switch it off (nor send null). The guard triggers are disabled here so that only the function
  -- itself can refuse; each call must also leave the stop on, unchanged and unlogged.
  begin
    alter table public.live_settings disable trigger live_settings_keep_stop;
    alter table public.live_settings disable trigger live_settings_keep_stop_after;
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', md, 'role', 'authenticated')::text, true);
    bad := '';
    foreach probe in array array['select public.admin_set_emergency_stop(false, ''Back on air'')',
                                 'select public.admin_set_emergency_stop(null, ''Back on air'')'] loop
      begin
        execute probe;
        bad := bad || probe || ' | ';
      exception when sqlstate '55000' then null;
                when others then bad := bad || probe || ' (' || sqlstate || ') | ';
      end;
    end loop;
    reset role;
    r := r || case when bad = '' and (select emergency_stop from public.live_settings where id = 1)
                    and (select emergency_reason from public.live_settings where id = 1) is distinct from 'Back on air'
                    and (select count(*) from public.moderation_actions where action = 'emergency_stop_off') = cnt0
                   then 'ok the function itself refuses a moderator''s off: the stop stays on, unchanged and unlogged; '
                   else 'FAIL moderator: ' || bad || '; ' end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  reset role;
  -- Switching it on still works as before: live streams and active sessions end, the reason is stored and logged.
  begin
    insert into public.live_streams (creator_id, provider_key, title, category, status, started_at)
    values (cr, 'livekit', 'Late show', cat, 'live', now()) returning id into st2;
    insert into public.private_sessions (creator_id, viewer_id, mode, category, requested_for, provider_key, status)
    values (cr, v, 'video', cat, now(), 'livekit', 'active') returning id into ses2;
    set local role authenticated;
    perform set_config('request.jwt.claims', json_build_object('sub', md, 'role', 'authenticated')::text, true);
    perform public.admin_set_emergency_stop(true, 'Drill');
    reset role;
    r := r || case when (select status from public.live_streams where id = st2) = 'terminated'
                    and (select termination_reason from public.live_streams where id = st2) = 'Emergency stop: Drill'
                    and (select status from public.private_sessions where id = ses2) = 'terminated'
                    and (select emergency_stop and emergency_reason = 'Drill' and updated_by = md
                         from public.live_settings where id = 1)
                    and exists (select 1 from public.moderation_actions where action = 'emergency_stop_on' and reason = 'Drill')
                   then 'ok a moderator can still switch the stop on, which ends live streams and active sessions; '
                   else 'FAIL emergency stop on behaviour changed; ' end;
    raise exception using errcode = 'P0099';
  exception when sqlstate 'P0099' then null;
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  js := public.live_webhook_ingest(secret, jsonb_build_object('event', 'participant_joined', 'id', 'EV_live_join',
          'room', jsonb_build_object('name', sroom), 'participant', jsonb_build_object('identity', cr::text)));
  r := r || case when (js->>'kick')::boolean then 'ok LiveKit is told to remove anyone joining a live room; '
                 else 'FAIL live room join not kicked; ' end;

  -- ===== Privileges: nothing to create, join or take part with =====
  select string_agg(f, ', ') into bad from unnest(array[
    'live_accept_agreement(text)', 'live_answer_guest_invite(uuid, boolean)', 'live_answer_session(uuid, boolean)',
    'live_broadcast_check(uuid)', 'live_chat_mute(uuid, uuid, integer)', 'live_give_consent(uuid, text, text)',
    'live_host_check(uuid)', 'live_invite_guest(uuid, uuid)', 'live_list_streams(text)',
    'live_my_publish_sources(uuid)', 'live_react(uuid, text)', 'live_room_for(uuid)', 'live_session_check(uuid, text)',
    'live_session_room(uuid)', 'live_set_guest_mute(uuid, uuid, text, boolean)', 'live_start_stream(uuid)',
    'live_viewer_cap()', 'live_watch_check(uuid, text)']) f
  where has_function_privilege('authenticated', 'public.' || f, 'execute')
     or has_function_privilege('anon', 'public.' || f, 'execute');
  r := r || case when bad is null then 'ok signed-in and anonymous users can call none of the 18 live-room functions; '
                 else 'FAIL still executable: ' || bad || '; ' end;
  select count(*) into n
  from unnest(array['live_streams', 'creators', 'creator_availability', 'private_sessions', 'live_chat_messages']) t,
       unnest(array['INSERT', 'UPDATE', 'DELETE']) p, unnest(array['authenticated', 'anon']) who
  where has_table_privilege(who, 'public.' || t, p) or (p <> 'DELETE' and has_any_column_privilege(who, 'public.' || t, p));
  r := r || case when n = 0 then 'ok no write privilege on streams, creators, availability, sessions or live chat; '
                 else format('FAIL %s write privileges left; ', n) end;
  select count(*) into n from pg_policy pp join pg_class c on c.oid = pp.polrelid
  where c.relname in ('live_streams', 'creators', 'creator_availability', 'private_sessions', 'live_chat_messages')
    and pp.polcmd in ('a', 'w', 'd') and pp.polpermissive;
  -- (Restrictive "suspended accounts cannot ..." policies stay: they can only narrow access.)
  r := r || case when n = 0 then 'ok no permissive insert, update or delete policy is left on those tables; '
                 else format('FAIL %s write policies left; ', n) end;
  r := r || case when exists (select 1 from pg_policy pp join pg_class c on c.oid = pp.polrelid
                              where c.relname = 'companion_availability' and pp.polname = 'availability delete own')
                 then 'ok the marketplace''s own availability policy is untouched; '
                 else 'FAIL companion_availability policy dropped; ' end;

  -- ===== As signed-in users, through every path =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cr, 'role', 'authenticated')::text, true);
  bad := '';
  foreach probe in array array[
    format('insert into public.live_streams (creator_id, provider_key, title, category) values (%L, %L, %L, %L)',
           cr, 'livekit', 'New stream', cat),
    format('update public.live_streams set title = %L where id = %L', 'Renamed', st),
    format('update public.creators set bio = %L where user_id = %L', 'New bio', cr),
    format('insert into public.creator_availability (creator_id, weekday, start_minute, end_minute, timezone) values (%L, 1, 600, 660, %L)',
           cr, 'Asia/Kolkata'),
    format('delete from public.creator_availability where creator_id = %L', cr),
    format('select public.live_start_stream(%L)', st),
    format('select public.live_broadcast_check(%L)', st),
    format('select public.live_invite_guest(%L, %L)', st, v),
    format('select public.live_my_publish_sources(%L)', st),
    format('select public.live_host_check(%L)', st),
    format('select public.live_chat_mute(%L, %L, 10)', st, v)]
  loop
    begin
      execute probe;
      bad := bad || format('[host allowed: %s] ', left(probe, 60));
    exception when insufficient_privilege then null;
      when others then bad := bad || format('[%s: %s] ', left(probe, 50), sqlerrm);
    end;
  end loop;
  perform set_config('request.jwt.claims', json_build_object('sub', v, 'role', 'authenticated')::text, true);
  foreach probe in array array[
    format('insert into public.creators (user_id, stage_name, country_code, categories) values (%L, %L, %L, array[%L])',
           v, 'Viewer Name', 'IN', cat),
    format('insert into public.private_sessions (creator_id, viewer_id, mode, category, requested_for, provider_key) values (%L, %L, %L, %L, now() + interval %L, %L)',
           cr, v, 'video', cat, '2 days', 'livekit'),
    format('insert into public.live_chat_messages (stream_id, sender_id, body) values (%L, %L, %L)', st, v, 'Hello'),
    format('select public.live_list_streams(%L)', 'IN'),
    format('select public.live_watch_check(%L, %L)', st, 'IN'),
    format('select * from public.live_room_for(%L)', st),
    format('select public.live_react(%L, %L)', st, 'heart'),
    format('select public.live_session_check(%L, %L)', ses, 'IN'),
    format('select * from public.live_session_room(%L)', ses),
    format('select public.live_answer_session(%L, true)', ses),
    format('select public.live_accept_agreement(%L)', 'v1'),
    format('select public.live_give_consent(%L, %L, %L)', st, 'guest', 'doc-1'),
    'select public.live_viewer_cap()']
  loop
    begin
      execute probe;
      bad := bad || format('[viewer allowed: %s] ', left(probe, 60));
    exception when insufficient_privilege then null;
      when others then bad := bad || format('[%s: %s] ', left(probe, 50), sqlerrm);
    end;
  end loop;
  r := r || case when bad = '' then 'ok every create, join, chat, react, invite and session attempt is refused with 42501; '
                 else 'FAIL ' || bad || '; ' end;
  -- History stays with the people it belongs to: a viewer still sees their own private sessions; live chat, as under
  -- any emergency stop, is visible only to the host and moderators.
  r := r || case when (select count(*) from public.private_sessions where id = ses) = 1
                  and (select count(*) from public.live_chat_messages where stream_id = st) = 0
                 then 'ok a viewer still sees their own sessions, and live chat is hidden from viewers while stopped; '
                 else 'FAIL viewer history; ' end;
  perform set_config('request.jwt.claims', json_build_object('sub', cr, 'role', 'authenticated')::text, true);
  r := r || case when (select count(*) from public.live_chat_messages where stream_id = st) = 1
                  and (select count(*) from public.live_streams where id = st) = 1
                 then 'ok the host still sees their stream and its chat history; ' else 'FAIL host history; ' end;
  reset role;
  r := r || case when (select count(*) from public.live_streams where id = st and status = 'live') = 1
                  and (select count(*) from public.live_chat_messages where stream_id = st) = 1
                 then 'ok historical rows are kept unchanged; ' else 'FAIL history changed; ' end;

  -- ===== Ordinary voice and video calls still work =====
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  c1 := public.call_start(b, 'video');
  perform set_config('request.jwt.claims', json_build_object('sub', b, 'role', 'authenticated')::text, true);
  r := r || case when public.call_answer(c1, true) = 'accepted' then 'ok a matched member answers a video call; '
                 else 'FAIL call answer; ' end;
  arr := public.call_join_check(c1);
  r := r || case when cardinality(arr) = 0 then 'ok the callee may join the call room; '
                 else 'FAIL call join refused: ' || array_to_string(arr, ',') || '; ' end;
  select room_name into croom from public.call_room(c1);
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  r := r || case when croom is not null and cardinality(public.call_join_check(c1)) = 0
                 then 'ok the caller gets the call room; ' else 'FAIL caller call room; ' end;
  reset role;
  r := r || case when private.room_allowed(croom, a) and private.room_allowed(croom, b) and not private.room_allowed(croom, v)
                 then 'ok only the two callers are allowed in the call room, emergency stop or not; '
                 else 'FAIL call room access; ' end;
  js := public.live_webhook_ingest(secret, jsonb_build_object('event', 'participant_joined', 'id', 'EV_call_join',
          'room', jsonb_build_object('name', croom), 'participant', jsonb_build_object('identity', a::text)));
  r := r || case when not (js->>'kick')::boolean then 'ok the signed webhook still admits callers to call rooms; '
                 else 'FAIL caller kicked from call room; ' end;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  perform public.call_hangup(c1);
  reset role;
  r := r || case when (select status from public.call_sessions where id = c1) not in ('ringing', 'accepted')
                 then 'ok hanging up ends the call; ' else 'FAIL hangup; ' end;
  r := r || case when has_function_privilege('authenticated', 'public.call_start(uuid, text)', 'execute')
                  and has_function_privilege('authenticated', 'public.call_join_check(uuid)', 'execute')
                  and has_function_privilege('anon', 'public.live_webhook_ingest(text, jsonb)', 'execute')
                  and has_function_privilege('anon', 'public.live_kicks_claim(text, integer)', 'execute')
                  and has_function_privilege('anon', 'public.live_kicks_done(text, bigint[])', 'execute')
                 then 'ok call functions, the webhook and the room-removal queue keep their grants; '
                 else 'FAIL call grants changed; ' end;

  -- ===== Marketplace chat and reviews (contact guard) still work =====
  insert into public.companion_profiles (user_id, headline, city, status) values (cm, 'Friendly city guide', 'Pune', 'approved');
  insert into public.conversations (member_id, companion_id) values (a, cm) returning id into cv;
  perform set_config('session_replication_role', 'replica', true);
  insert into public.bookings (member_id, companion_id, category, service_title, pricing, starts_at, ends_at, timezone,
    price_inr, commission_pct, meeting_point, cancellation_policy, status, completed_at)
  values (a, cm, 'coffee', 'Coffee walk', 'hourly', now() - interval '3 hours', now() - interval '1 hour', 'Asia/Kolkata',
          800, 0, 'Cafe Goodluck', 'Free until 24 hours before', 'completed', now() - interval '30 minutes')
  returning id into bk;
  perform set_config('session_replication_role', 'origin', true);
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', a, 'role', 'authenticated')::text, true);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, a, 'Is Saturday at 5 pm fine?');
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, a, 'whatsapp me');
    r := r || 'FAIL marketplace chat accepted WhatsApp; ';
  exception when check_violation then r := r || 'ok marketplace chat works and still refuses contact details; ';
  end;
  begin
    perform public.review_create(bk, 5, 'Call me on 98765 43210');
    r := r || 'FAIL review accepted a number; ';
  exception when check_violation then null;
  end;
  r := r || case when public.review_create(bk, 5, 'Great conversation and a lovely walk around the lake') is not null
                 then 'ok reviews work and still refuse contact details; ' else 'FAIL review; ' end;
  reset role;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end;
$$;
