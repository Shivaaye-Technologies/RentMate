-- Live rooms and live streaming are removed from RentMate (task 1b). Append-only.
-- Closes them in the database, whatever an app or an old client still tries:
--   * the existing emergency stop is switched on, so every broadcast, watch and private-session check fails and
--     LiveKit removes anyone who joins a live-stream or private-session room (private.room_allowed refuses both while
--     it is on; this migration adds that check for private-session rooms, which lacked it), and it can no longer be
--     switched off: admin_set_emergency_stop refuses "off", and a trigger on live_settings refuses it on every other
--     path, as well as deleting or truncating the row;
--   * signed-in users can no longer create, schedule or edit streams, apply as or edit a creator, publish availability,
--     request private sessions, post or react in live chat, invite or answer guests, accept agreements, give consent,
--     or ask for a stream or session room, listing or check.
-- Kept on purpose:
--   * ordinary one-to-one voice and video calls (call_sessions and every call_* function), which share LiveKit, the
--     signed webhook (live_webhook_ingest) and the room-removal queue (live_kicks_claim/live_kicks_done);
--   * every historical row: nothing is deleted, ended or rewritten, and no table or function is dropped (only the
--     eight insert/update policies that the revoked privileges leave unusable);
--   * reading one's own history, ending or leaving a stream or session (live_end_stream, live_end_session,
--     live_remove_guest, live_revoke_consent, live_chat_hide), reports, creator support tickets and appeals, and every
--     role-checked admin and moderator function (they need the moderator or admin role).
-- Anyone still in a live room when this is applied is removed by LiveKit on their next join event; end active rooms
-- first with the moderator emergency stop if any exist.
-- Rollback: docs/rollback/20261212_live_rooms_closed.rollback.sql (not a migration). It restores these privileges and
-- admin_set_emergency_stop and private.room_allowed as they were, removes the guard trigger, and restores the previous
-- emergency-stop setting, which this migration records in the moderation log.

-- Record the setting being replaced, for the rollback.
select private.log_action('live_rooms_closed', 'platform', null,
  'Live rooms and live streaming removed from RentMate (task 1b).',
  (select jsonb_build_object('previous_emergency_stop', s.emergency_stop,
                             'previous_emergency_reason', s.emergency_reason,
                             'previous_updated_by', s.updated_by,
                             'previous_updated_at', s.updated_at)
   from public.live_settings s where s.id = 1));

update public.live_settings
set emergency_stop = true,
    emergency_reason = 'Live rooms and live streaming are no longer part of RentMate.',
    updated_by = null,
    updated_at = now()
where id = 1;

-- The stop now stays on. public.admin_set_emergency_stop keeps its signature, owner and privileges (moderators and
-- admins only, checked first exactly as before) and still switches the stop on, ending live streams and active
-- sessions; it now refuses to switch it off.
create or replace function public.admin_set_emergency_stop(p_on boolean, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  if not coalesce(p_on, false) then
    raise exception 'Live rooms and live streaming have been removed from RentMate, so the emergency stop stays on.'
      using errcode = '55000';
  end if;
  update public.live_settings set emergency_stop = true, emergency_reason = p_reason,
    updated_by = (select auth.uid()), updated_at = now() where id = 1;
  update public.live_streams set status = 'terminated', ended_at = now(), terminated_by = (select auth.uid()),
    termination_reason = coalesce('Emergency stop: ' || p_reason, 'Emergency stop')
  where status = 'live';
  update public.private_sessions set status = 'terminated', ended_at = now() where status = 'active';
  perform private.log_action('emergency_stop_on', 'platform', null, p_reason);
end;
$$;

-- No other path either: whoever writes to live_settings (the service role, which has TRUNCATE and TRIGGER there by
-- Supabase's default privileges, or the table owner), the stop cannot go from on to off, and the row cannot be deleted or
-- truncated (every check reads a missing row as "off"). Other columns can still change. Only the rollback, run as the
-- owner, removes this guard.
create function private.live_settings_keep_stop()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'UPDATE' then
    if old.emergency_stop and not new.emergency_stop then
      raise exception 'Live rooms and live streaming have been removed from RentMate, so the emergency stop stays on.'
        using errcode = '55000';
    end if;
    return new;
  end if;
  raise exception 'The live settings row holds the emergency stop and cannot be removed.' using errcode = '55000';
end;
$$;
revoke execute on function private.live_settings_keep_stop() from public, anon, authenticated;
create trigger live_settings_keep_stop before update or delete on public.live_settings
  for each row execute function private.live_settings_keep_stop();
create trigger live_settings_keep_row before truncate on public.live_settings
  for each statement execute function private.live_settings_keep_stop();
-- Checked again after the row is written: BEFORE row triggers run in name order, so a later-named BEFORE trigger
-- (the service role holds TRIGGER on this table) could otherwise flip the stop off after the check above.
create trigger live_settings_keep_stop_after after update on public.live_settings
  for each row execute function private.live_settings_keep_stop();

-- Who LiveKit lets into a room (the signed webhook removes anyone it refuses). Live-stream rooms already refuse
-- everyone while the emergency stop is on; private-session rooms did not, so they are brought into line here. The call
-- branch, first, is unchanged: ordinary voice and video calls never look at the emergency stop.
create or replace function private.room_allowed(p_room text, p_user uuid)
returns boolean
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  c public.call_sessions;
  s public.live_streams;
  ps public.private_sessions;
begin
  if p_user is null then return false; end if;
  select * into c from public.call_sessions where room_name = p_room;
  if found then return cardinality(private.call_problems(c.id, p_user)) = 0; end if;
  select * into s from public.live_streams where room_name = p_room;
  if found then
    if private.is_suspended(p_user) or s.status not in ('scheduled', 'live')
       or (select emergency_stop from public.live_settings where id = 1) then return false; end if;
    if p_user = s.creator_id or p_user = any (s.participants) then return true; end if;
    return s.status = 'live' and not private.blocked_pair(p_user, s.creator_id)
       and not exists (select 1 from unnest(s.participants) g where private.blocked_pair(p_user, g))
       and not private.is_suspended(s.creator_id);
  end if;
  select * into ps from public.private_sessions where room_name = p_room;
  if found then
    -- Private sessions honour the emergency stop exactly as live streams do above (added by this migration).
    if (select emergency_stop from public.live_settings where id = 1) then return false; end if;
    return p_user in (ps.creator_id, ps.viewer_id) and ps.status in ('accepted', 'active')
       and not private.is_suspended(ps.creator_id) and not private.is_suspended(ps.viewer_id)
       and not private.blocked_pair(ps.creator_id, ps.viewer_id);
  end if;
  return false; -- unknown room
end;
$$;

-- Writing live-room data directly (revoking the table privilege also revokes its column grants).
revoke insert, update on public.live_streams from public, anon, authenticated;
revoke insert, update on public.creators from public, anon, authenticated;
revoke insert, delete on public.creator_availability from public, anon, authenticated;
revoke insert on public.private_sessions from public, anon, authenticated;
revoke insert on public.live_chat_messages from public, anon, authenticated;

-- Their insert and update policies would now never apply (the privilege is checked first), so they are removed too
-- rather than left looking active. Read policies stay. The rollback recreates these exactly.
drop policy "streams schedule own" on public.live_streams;
drop policy "streams edit own scheduled" on public.live_streams;
drop policy "creators apply as self" on public.creators;
drop policy "creators edit own" on public.creators;
drop policy "availability own" on public.creator_availability;
drop policy "availability delete own" on public.creator_availability;
drop policy "sessions request as viewer" on public.private_sessions;
drop policy "chat post" on public.live_chat_messages;

-- Creating, joining and taking part through functions.
revoke execute on function public.live_accept_agreement(text) from public, anon, authenticated;
revoke execute on function public.live_answer_guest_invite(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.live_answer_session(uuid, boolean) from public, anon, authenticated;
revoke execute on function public.live_broadcast_check(uuid) from public, anon, authenticated;
revoke execute on function public.live_chat_mute(uuid, uuid, integer) from public, anon, authenticated;
revoke execute on function public.live_give_consent(uuid, text, text) from public, anon, authenticated;
revoke execute on function public.live_host_check(uuid) from public, anon, authenticated;
revoke execute on function public.live_invite_guest(uuid, uuid) from public, anon, authenticated;
revoke execute on function public.live_list_streams(text) from public, anon, authenticated;
revoke execute on function public.live_my_publish_sources(uuid) from public, anon, authenticated;
revoke execute on function public.live_react(uuid, text) from public, anon, authenticated;
revoke execute on function public.live_room_for(uuid) from public, anon, authenticated;
revoke execute on function public.live_session_check(uuid, text) from public, anon, authenticated;
revoke execute on function public.live_session_room(uuid) from public, anon, authenticated;
revoke execute on function public.live_set_guest_mute(uuid, uuid, text, boolean) from public, anon, authenticated;
revoke execute on function public.live_start_stream(uuid) from public, anon, authenticated;
revoke execute on function public.live_viewer_cap() from public, anon, authenticated;
revoke execute on function public.live_watch_check(uuid, text) from public, anon, authenticated;
