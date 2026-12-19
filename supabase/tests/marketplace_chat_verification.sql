-- Verification enforcement on marketplace chat (migration 20261218100000_marketplace_chat_verification.sql).
-- Always rolls back. Every result must start with "ok".
do $$
declare
  modr uuid := gen_random_uuid();  -- moderator
  cm uuid := gen_random_uuid();    -- companion
  mb uuid := gen_random_uuid();    -- member, verified later
  un uuid := gen_random_uuid();    -- member who never verifies
  out_ uuid := gen_random_uuid();  -- signed-in outsider
  cm2 uuid := gen_random_uuid();   -- a companion who also books as a member
  r text := ''; n bigint; cv uuid; cv_un uuid; cv2 uuid; t text; d text; probe text; bad text;
begin
  insert into auth.users (id, email, aud, role)
  select u, u::text || '@chatverify.test', 'authenticated', 'authenticated' from unnest(array[modr, cm, mb, un, out_, cm2]) u;
  insert into public.profiles (id, display_name, age, looking_for, age_min, age_max)
  select u, 'Member', 30, 'friendship', 18, 60 from unnest(array[modr, cm, mb, un, out_, cm2]) u;
  insert into private.user_roles (user_id, role) values (modr, 'moderator');

  -- Enforcement off (the default): a companion is approved and marketplace chat works as before.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, about, city, area, languages, interests)
    values (cm, 'Friendly city guide and coffee chats', 'I love walks and museums.', 'Pune', 'Baner', '{English}', '{Museums}');
  perform set_config('request.jwt.claims', json_build_object('sub', modr, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm, 'approved', true, 'Identity and age checked');
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  insert into public.companion_profiles (user_id, headline, about, city, area, languages, interests)
    values (cm2, 'Board games and cafes', 'Weekend board games.', 'Pune', 'Kothrud', '{English}', '{Games}');
  perform set_config('request.jwt.claims', json_build_object('sub', modr, 'role', 'authenticated')::text, true);
  perform public.admin_review_companion(cm2, 'approved', true, 'Identity and age checked');
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  cv_un := public.conversation_open(cm);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, un, 'Hello, are you free on Saturday?');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, cm, 'Yes, Saturday works.');
  reset role;
  select count(*) into n from public.conversation_messages where conversation_id = cv_un;
  r := r || case when n = 2 then 'ok with enforcement off unverified members and companions chat as before; '
                 else 'FAIL chat with enforcement off; ' end;
  r := r || case when (select count(*) from pg_trigger t join pg_class c on c.oid = t.tgrelid
                       where t.tgname = 'b_require_verification' and c.relname in ('conversations', 'conversation_messages')
                         and t.tgenabled = 'O') = 2
                 then 'ok both marketplace chat tables carry the verification trigger; ' else 'FAIL triggers missing; ' end;

  -- ===== Enforcement on =====
  update public.verification_settings set enforced = true where id = 1;
  set local role authenticated;

  -- An unverified member cannot open a new conversation.
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    perform public.conversation_open(cm);
    r := r || 'FAIL unverified member opened a conversation; ';
  exception when sqlstate 'P0001' then
    get stacked diagnostics t = message_text, d = pg_exception_detail;
    r := r || case when d = 'verification:phone,email,selfie' and t like 'Verify your phone, email, selfie before messaging companions%'
                   then 'ok an unverified member cannot open a marketplace conversation and is told which checks are missing; '
                   else 'FAIL open refusal text ' || coalesce(d, '') || '; ' end;
  end;
  select count(*) into n from public.conversations where member_id = mb;
  r := r || case when n = 0 then 'ok nothing is kept from the refused open; ' else 'FAIL conversation kept; ' end;
  -- No direct insert into conversations either (no privilege; the trigger would refuse anyway).
  begin
    insert into public.conversations (member_id, companion_id) values (mb, cm);
    r := r || 'FAIL direct conversation insert; ';
  exception when insufficient_privilege or sqlstate 'P0001' then
    r := r || 'ok a conversation cannot be created by a direct insert; ';
  end;

  -- An unverified member in a conversation opened before enforcement cannot send.
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, un, 'One more thing');
    r := r || 'FAIL unverified member sent a message; ';
  exception when sqlstate 'P0001' then
    get stacked diagnostics d = pg_exception_detail;
    r := r || case when d = 'verification:phone,email,selfie'
                   then 'ok an unverified member cannot send in an existing conversation and is told what is missing; '
                   else 'FAIL send detail ' || coalesce(d, '') || '; ' end;
  end;
  -- The verification check comes first: an unverified sender with contact details gets the verification refusal.
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, un, 'Call me on 98765 43210');
    r := r || 'FAIL unverified contact message stored; ';
  exception when sqlstate 'P0001' then
    get stacked diagnostics d = pg_exception_detail;
    r := r || case when d like 'verification:%' then 'ok the verification check runs before Contact Guard; '
                   else 'FAIL order ' || coalesce(d, '') || '; ' end;
              when check_violation then r := r || 'FAIL Contact Guard answered before the verification check; ';
  end;
  -- Spoofing a verified sender does not help: the sender must be the signed-in user (policy), checked after the gate.
  reset role;
  update auth.users set phone_confirmed_at = now(), email_confirmed_at = now() where id = cm;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  -- Writing under someone else's id, or into someone else's conversation, gets the same 42501 as with enforcement
  -- off: the refusal never reveals the other person's verification state.
  bad := '';
  foreach probe in array array[
    format('insert into public.conversation_messages (conversation_id, sender_id, body) values (%L, %L, %L)', cv_un, cm, 'Pretending to be the companion'),
    format('insert into public.conversation_messages (conversation_id, sender_id, body) values (%L, %L, %L)', gen_random_uuid(), mb, 'Probe'),
    format('insert into public.conversation_messages (conversation_id, sender_id, body) values (%L, %L, %L)', cv_un, mb, 'Probe'),
    format('insert into public.likes (liker_id, liked_id) values (%L, %L)', mb, cm),
    format('insert into public.messages (match_id, sender_id, body) values (%L, %L, %L)', gen_random_uuid(), mb, 'Probe')] loop
    begin
      execute probe;
      bad := bad || 'accepted | ';
    exception when insufficient_privilege then null;
              when others then
                get stacked diagnostics d = pg_exception_detail;
                bad := bad || sqlstate || ' ' || coalesce(d, '') || ' | ';
    end;
  end loop;
  r := r || case when bad = '' then 'ok spoofed senders, likers and unknown conversations get only 42501 and learn nothing; '
                 else 'FAIL spoof probes ' || bad || '; ' end;
  -- An outsider writing as themselves into someone else's conversation: 42501 too.
  perform set_config('request.jwt.claims', json_build_object('sub', out_, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, out_, 'Hello from outside');
    r := r || 'FAIL outsider message; ';
  exception when insufficient_privilege then r := r || 'ok an outsider gets 42501 before any verification check; ';
  end;
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  -- Reading the existing conversation stays possible (enforcement gates actions, not history).
  select count(*) into n from public.conversation_messages where conversation_id = cv_un;
  r := r || case when n = 2 then 'ok the unverified member can still read the existing messages; ' else 'FAIL read ' || n || '; ' end;

  -- The companion needs the companion checks to reply (government ID and age included).
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, cm, 'Still free on Saturday');
    r := r || 'FAIL unverified companion replied; ';
  exception when sqlstate 'P0001' then
    get stacked diagnostics d = pg_exception_detail;
    r := r || case when d = 'verification:selfie,government_id'
                   then 'ok a companion without selfie and ID checks cannot reply; ' else 'FAIL companion detail ' || coalesce(d, '') || '; ' end;
  end;
  reset role;
  select count(*) into n from public.conversation_messages where conversation_id = cv_un;
  r := r || case when n = 2 then 'ok no refused message was stored; ' else 'FAIL stored ' || n || '; ' end;

  -- ===== Once verified, chat works =====
  update auth.users set phone_confirmed_at = now(), email_confirmed_at = now() where id = mb;
  insert into private.user_verifications (user_id, kind, status, provider, provider_ref, verified_at)
  values (mb, 'selfie', 'verified', 'test_vendor', 'sf-mb', now()),
         (cm, 'selfie', 'verified', 'test_vendor', 'sf-cm', now());
  insert into private.user_verifications (user_id, kind, status, provider, provider_ref, adult, verified_gender, verified_at)
  values (cm, 'government_id', 'verified', 'test_vendor', 'id-cm', true, 'female', now());
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  cv := public.conversation_open(cm);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'Hi! Is Sunday free?');
  perform set_config('request.jwt.claims', json_build_object('sub', cm, 'role', 'authenticated')::text, true);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, cm, 'Sunday is free.');
  reset role;
  select count(*) into n from public.conversation_messages where conversation_id = cv;
  r := r || case when n = 2 then 'ok a verified member and a verified companion can open and chat; ' else 'FAIL verified chat ' || n || '; ' end;

  -- Contact Guard still applies to verified senders, after the verification gate.
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'Call me on 98765 43210');
    r := r || 'FAIL contact details sent; ';
  exception when check_violation then r := r || 'ok Contact Guard still refuses contact details from a verified sender; ';
  end;
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '98765');
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, '43210');
    r := r || 'FAIL split contact sent; ';
  exception when check_violation then r := r || 'ok a number split across two messages is still refused; ';
  end;
  -- A companion who books as a member needs only the member checks to open and send (no government ID here).
  reset role;
  update auth.users set phone_confirmed_at = now(), email_confirmed_at = now() where id = cm2;
  insert into private.user_verifications (user_id, kind, status, provider, provider_ref, verified_at)
  values (cm2, 'selfie', 'verified', 'test_vendor', 'sf-cm2', now());
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', cm2, 'role', 'authenticated')::text, true);
  cv2 := public.conversation_open(cm);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv2, cm2, 'Hello, booking as a member');
  r := r || 'ok a companion writing as a member needs only the member checks; ';
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  -- An expired selfie counts as unverified again.
  reset role;
  update private.user_verifications set expires_at = now() - interval '1 minute' where user_id = mb and kind = 'selfie';
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', mb, 'role', 'authenticated')::text, true);
  begin
    insert into public.conversation_messages (conversation_id, sender_id, body) values (cv, mb, 'See you then');
    r := r || 'FAIL expired selfie accepted; ';
  exception when sqlstate 'P0001' then r := r || 'ok an expired check blocks sending again; ';
  end;
  reset role;
  perform set_config('request.jwt.claims', '', true);

  -- ===== Switching enforcement off restores the old behaviour =====
  update public.verification_settings set enforced = false where id = 1;
  set local role authenticated;
  perform set_config('request.jwt.claims', json_build_object('sub', un, 'role', 'authenticated')::text, true);
  insert into public.conversation_messages (conversation_id, sender_id, body) values (cv_un, un, 'Back again');
  reset role;
  perform set_config('request.jwt.claims', '', true);
  select count(*) into n from public.conversation_messages where conversation_id = cv_un;
  r := r || case when n = 3 then 'ok with enforcement off again unverified members can send; ' else 'FAIL off again ' || n || '; ' end;

  raise exception 'ROLLED BACK. RESULTS: %', r;
end $$;
