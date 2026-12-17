-- Rollback for 20261212100000_live_rooms_closed.sql. NOT a migration. Run by hand only after review, through
-- scripts/rollback/run-rollback.sh (one transaction, ON_ERROR_STOP, checked history delete).
-- Reopens live rooms in the database: restores exactly the client privileges that migration revoked (with the same
-- column lists as the original grants), the eight insert/update policies it dropped, private.room_allowed and
-- public.admin_set_emergency_stop as they were before, removes the trigger that kept the stop on, and restores the
-- emergency-stop setting it replaced, read from the moderation log entry
-- it wrote (when that entry is missing, the stop is switched off). Writes a 'live_rooms_reopened' log entry. No data is
-- deleted. The apps no longer show live rooms after task 1b, so roll the app changes back too to offer them again.
-- The supabase_migrations row is NOT removed here.
begin;

grant insert (creator_id, provider_key, title, category, scheduled_at, participants, countries_allowed)
  on public.live_streams to authenticated;
grant update (title, scheduled_at) on public.live_streams to authenticated;
grant insert (user_id, stage_name, bio, country_code, categories) on public.creators to authenticated;
grant update (stage_name, bio, categories) on public.creators to authenticated;
grant insert, delete on public.creator_availability to authenticated;
grant insert (creator_id, viewer_id, mode, category, requested_for, provider_key) on public.private_sessions to authenticated;
grant insert (stream_id, sender_id, body) on public.live_chat_messages to authenticated;

create policy "streams schedule own" on public.live_streams for insert to authenticated
  with check (creator_id = (select auth.uid())
              and exists (select 1 from public.creators c where c.user_id = live_streams.creator_id and c.status = 'approved'));
create policy "streams edit own scheduled" on public.live_streams for update to authenticated
  using (creator_id = (select auth.uid()) and status = 'scheduled')
  with check (creator_id = (select auth.uid()) and status = 'scheduled');
create policy "creators apply as self" on public.creators for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "creators edit own" on public.creators for update to authenticated
  using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()));
create policy "availability own" on public.creator_availability for insert to authenticated
  with check (creator_id = (select auth.uid()));
create policy "availability delete own" on public.creator_availability for delete to authenticated
  using (creator_id = (select auth.uid()));
create policy "sessions request as viewer" on public.private_sessions for insert to authenticated
  with check (viewer_id = (select auth.uid())
              and exists (select 1 from public.creators c where c.user_id = private_sessions.creator_id and c.status = 'approved')
              and not private.blocked_either(creator_id));
create policy "chat post" on public.live_chat_messages for insert to authenticated
  with check (sender_id = (select auth.uid()) and private.chat_visible(stream_id)
              and not private.is_suspended((select auth.uid()))
              and not exists (select 1 from public.live_chat_mutes m
                              where m.stream_id = live_chat_messages.stream_id and m.user_id = (select auth.uid())
                                and m.muted_until > now()));

grant execute on function public.live_accept_agreement(text) to authenticated;
grant execute on function public.live_answer_guest_invite(uuid, boolean) to authenticated;
grant execute on function public.live_answer_session(uuid, boolean) to authenticated;
grant execute on function public.live_broadcast_check(uuid) to authenticated;
grant execute on function public.live_chat_mute(uuid, uuid, integer) to authenticated;
grant execute on function public.live_give_consent(uuid, text, text) to authenticated;
grant execute on function public.live_host_check(uuid) to authenticated;
grant execute on function public.live_invite_guest(uuid, uuid) to authenticated;
grant execute on function public.live_list_streams(text) to authenticated;
grant execute on function public.live_my_publish_sources(uuid) to authenticated;
grant execute on function public.live_react(uuid, text) to authenticated;
grant execute on function public.live_room_for(uuid) to authenticated;
grant execute on function public.live_session_check(uuid, text) to authenticated;
grant execute on function public.live_session_room(uuid) to authenticated;
grant execute on function public.live_set_guest_mute(uuid, uuid, text, boolean) to authenticated;
grant execute on function public.live_start_stream(uuid) to authenticated;
grant execute on function public.live_viewer_cap() to authenticated;
grant execute on function public.live_watch_check(uuid, text) to authenticated;

-- private.room_allowed exactly as 20261121090000_calls_and_live_rooms defined it (no emergency-stop check for
-- private-session rooms).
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
    return p_user in (ps.creator_id, ps.viewer_id) and ps.status in ('accepted', 'active')
       and not private.is_suspended(ps.creator_id) and not private.is_suspended(ps.viewer_id)
       and not private.blocked_pair(ps.creator_id, ps.viewer_id);
  end if;
  return false; -- unknown room
end;
$$;

-- Remove the guard that keeps the stop on (created by that migration), before the stop is restored below.
drop trigger live_settings_keep_stop on public.live_settings;
drop trigger live_settings_keep_row on public.live_settings;
drop trigger live_settings_keep_stop_after on public.live_settings;
drop function private.live_settings_keep_stop();

-- public.admin_set_emergency_stop exactly as 20261101090000_live_foundation defined it (it can switch the stop off).
create or replace function public.admin_set_emergency_stop(p_on boolean, p_reason text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  update public.live_settings set emergency_stop = p_on, emergency_reason = p_reason,
    updated_by = (select auth.uid()), updated_at = now() where id = 1;
  if p_on then
    update public.live_streams set status = 'terminated', ended_at = now(), terminated_by = (select auth.uid()),
      termination_reason = coalesce('Emergency stop: ' || p_reason, 'Emergency stop')
    where status = 'live';
    update public.private_sessions set status = 'terminated', ended_at = now() where status = 'active';
  end if;
  perform private.log_action(case when p_on then 'emergency_stop_on' else 'emergency_stop_off' end, 'platform', null, p_reason);
end;
$$;

update public.live_settings s
set emergency_stop = coalesce((prev.details->>'previous_emergency_stop')::boolean, false),
    emergency_reason = prev.details->>'previous_emergency_reason',
    updated_by = (prev.details->>'previous_updated_by')::uuid,
    updated_at = coalesce((prev.details->>'previous_updated_at')::timestamptz, now())
from (select coalesce((select m.details from public.moderation_actions m where m.action = 'live_rooms_closed'
                       order by m.id desc limit 1), '{}'::jsonb) as details) prev
where s.id = 1;

select private.log_action('live_rooms_reopened', 'platform', null,
  'Rollback of 20261212100000_live_rooms_closed.', '{}'::jsonb);

commit;
