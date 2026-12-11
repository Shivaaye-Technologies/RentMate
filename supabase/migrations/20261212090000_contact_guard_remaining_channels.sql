-- Contact-detail guard on the remaining communication channels. Append-only.
-- Adds the existing contact guard (private.contact_info, private.contact_info_joined, private.contact_split_tail and
-- private.contact_message, exactly as version 14 defines them) to three places that so far ran only the
-- adult-content check:
--   * public.conversation_messages.body (marketplace chat): single messages and contact details split across the
--     sender's own recent messages, with the same window as the booking chat (5 messages, 15 minutes);
--   * public.reviews.comment (written by public.review_create): the whole comment;
--   * public.live_chat_messages.body (live-room chat): single messages and split contact details.
-- No guard function is changed: two new trigger functions call the version 14 helpers, so the rules stay identical
-- on every channel and in the apps (apps/web/src/contactGuard.ts). Refusals use the guard's own error (23514,
-- detail 'contact:<kind>'), which the web and Android apps already explain.
-- Existing rows are not read or changed. An UPDATE is checked only when the text itself changes, so marking a chat
-- read or moderating a review never fails because of an older row.
-- The split check runs before row-level security. For a signed-in user it reads, locks and re-times nothing unless the
-- row is written as that user AND that user is a participant of the conversation (private.conversation_peer) or allowed
-- in the room's chat (private.chat_visible). Any other insert returns from it untouched and row-level security refuses
-- it with the same 42501 whatever its text, so through this check an outsider can neither learn from nor delay anyone's
-- messages. (The single-message check reads only the inserted text itself.) Trusted server-side writers (no signed-in
-- user) are checked as the sender they write for.
-- Rollback: docs/rollback/20261212_contact_guard_remaining_channels.rollback.sql (not a migration).

-- One message or comment on its own.
create function private.reject_channel_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  col text := case tg_table_name when 'reviews' then 'comment' else 'body' end;
  n jsonb := to_jsonb(new);
  k text;
begin
  if tg_op = 'UPDATE' and (n->col) is not distinct from (to_jsonb(old)->col) then
    return new;
  end if;
  k := private.contact_info(n->>col);
  if k is not null then
    raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k;
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_channel_contact() from public, anon, authenticated;

-- Contact details completed across the sender's own recent messages (as private.reject_split_contact does for the
-- dating and booking chats): the last 5 of the sender's messages from the last 15 minutes in the same conversation or
-- live room are read with the new one, and it is refused when it completes a contact detail that the earlier
-- messages did not already contain. Messages of a conversation or room are checked one at a time.
create function private.reject_channel_split_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  uid uuid := (select auth.uid());
  -- The signed-in user, or for a trusted server-side writer (no signed-in user) the sender it writes for.
  me uuid := coalesce(uid, new.sender_id);
  conv uuid;
  at_ timestamptz;
  bodies text[];
  ats timestamptz[];
  seps text[];
  n int;
  i int;
  j int;
  prior text;
  sep text;
  nxt text;
  k text;
begin
  -- A signed-in user may only write as themselves, and row-level security (checked after this trigger) refuses any
  -- other sender_id. Return before taking a lock, setting a time or reading any message, so a spoofed sender_id
  -- learns nothing about someone else's conversation: every such insert fails with the same 42501. Outsiders writing
  -- as themselves are turned away the same way below, before each lock.
  if uid is not null and new.sender_id is distinct from uid then return new; end if;
  if me is null then return new; end if;
  if tg_table_name = 'conversation_messages' then
    conv := new.conversation_id;
    -- Only the conversation's two participants take its lock (the participant part of the row-level security test
    -- that follows; a participant it later refuses, e.g. blocked or suspended, may still hold the lock for this one
    -- statement), so an outsider gets 42501 at once and cannot delay or detect anyone's messages.
    if uid is not null and private.conversation_peer(conv) is null then return new; end if;
    perform pg_advisory_xact_lock(hashtextextended('chat:c:' || conv::text, 0));
    -- Each message is stored later than every message already stored, so the stored order is the checked order.
    new.created_at := greatest(clock_timestamp(),
      coalesce((select max(m.created_at) from public.conversation_messages m where m.conversation_id = conv),
               '-infinity'::timestamptz) + interval '1 microsecond');
    at_ := new.created_at;
    select array_agg(y.body order by y.created_at), array_agg(y.created_at order by y.created_at)
      into bodies, ats
      from (select m.body, m.created_at from public.conversation_messages m
            where m.conversation_id = conv and m.sender_id = me
              and m.created_at > at_ - interval '15 minutes'
            order by m.created_at desc limit 5) y;
  elsif tg_table_name = 'live_chat_messages' then
    conv := new.stream_id;
    -- Only people allowed in the room's chat (its hosts, moderators and allowed viewers: the private.chat_visible
    -- part of the row-level security test that follows; a muted or suspended one may still hold it for this one
    -- statement) take its lock.
    if uid is not null and not coalesce(private.chat_visible(conv), false) then return new; end if;
    perform pg_advisory_xact_lock(hashtextextended('chat:l:' || conv::text, 0));
    -- As above: the stored time is set here, never by the client, so the stored order is the checked order.
    -- (private.screen_live_chat's own reset tests current_user, which inside its security definer body is the owner,
    -- so it never applies.)
    new.created_at := greatest(clock_timestamp(),
      coalesce((select max(m.created_at) from public.live_chat_messages m where m.stream_id = conv),
               '-infinity'::timestamptz) + interval '1 microsecond');
    at_ := new.created_at;
    select array_agg(y.body order by y.created_at), array_agg(y.created_at order by y.created_at)
      into bodies, ats
      from (select m.body, m.created_at from public.live_chat_messages m
            where m.stream_id = conv and m.sender_id = me
              and m.created_at > at_ - interval '15 minutes'
            order by m.created_at desc limit 5) y;
  else
    return new;
  end if;
  n := coalesce(cardinality(bodies), 0);
  if n = 0 then return new; end if;
  -- chr(31) joins messages of one turn; chr(30) where someone else wrote in between.
  seps := array_fill(''::text, array[n + 1]);
  for i in 1 .. n loop
    if tg_table_name = 'conversation_messages' then
      seps[i + 1] := case when exists (select 1 from public.conversation_messages r
                                        where r.conversation_id = conv and r.sender_id <> me
                                          and r.created_at > ats[i]
                                          and r.created_at <= case when i = n then at_ else ats[i + 1] end)
                          then chr(30) else chr(31) end;
    else
      seps[i + 1] := case when exists (select 1 from public.live_chat_messages r
                                        where r.stream_id = conv and r.sender_id <> me
                                          and r.created_at > ats[i]
                                          and r.created_at <= case when i = n then at_ else ats[i + 1] end)
                          then chr(30) else chr(31) end;
    end if;
    bodies[i] := private.contact_split_tail(translate(bodies[i], chr(30) || chr(31), '  '));
  end loop;
  nxt := translate(coalesce(new.body, ''), chr(30) || chr(31), '  ');
  sep := seps[n + 1];
  for i in 1 .. n loop
    prior := bodies[i];
    for j in i + 1 .. n loop
      prior := prior || seps[j] || bodies[j];
    end loop;
    k := private.contact_info_joined(prior || sep || nxt);
    if k is not null and private.contact_info_joined(prior) is null then
      raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
        hint = 'Contact details split across messages are not allowed either.';
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function private.reject_channel_split_contact() from public, anon, authenticated;

create trigger reject_contact_info before insert or update on public.conversation_messages
  for each row execute function private.reject_channel_contact();
create trigger reject_split_contact before insert on public.conversation_messages
  for each row execute function private.reject_channel_split_contact();
create trigger reject_contact_info before insert or update on public.reviews
  for each row execute function private.reject_channel_contact();
create trigger reject_contact_info before insert or update on public.live_chat_messages
  for each row execute function private.reject_channel_contact();
create trigger reject_split_contact before insert on public.live_chat_messages
  for each row execute function private.reject_channel_split_contact();
