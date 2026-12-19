-- Verification enforcement covers marketplace chat (phase 4, launch blocker 5, server side).
--
-- private.enforce_member_verification already gates likes, messages, calls, booking messages and booking requests
-- when public.verification_settings.enforced is on. Marketplace chat (member <-> companion, before any booking) was
-- not covered, so an unverified member could open a conversation with a companion and message them. This migration:
--   * gates opening a marketplace conversation (every route that inserts into public.conversations: today only
--     public.conversation_open, a SECURITY DEFINER function; clients have no insert privilege) with the member checks;
--   * gates every marketplace chat message (public.conversation_messages, which signed-in clients insert directly) with
--     the sender's checks: the member checks for the member, the companion checks (government ID and age included) when
--     the conversation's companion replies.
-- Like Contact Guard, the check steps aside for a caller writing under someone else's id or into a conversation they
-- are not part of (the insert policy refuses them with 42501), so a refusal never reveals another person's
-- verification state; the same guard now covers likes and messages, which had that leak for the member checks.
-- Both triggers are named b_require_verification, so they fire before the rate limit, the prohibited-text check and
-- Contact Guard (reject_contact_info, reject_split_contact), which are unchanged. With enforcement off (the default)
-- nothing changes. Marketplace chat is not in the realtime publication and has no API route; reading stays limited to
-- the two participants by the existing policies.
--
-- Not changed: booking chat, reviews, one-to-one calls, the checks required for likes and messages, Contact Guard,
-- any grant or policy.
-- Rollback: docs/rollback/20261218_marketplace_chat_verification.rollback.sql.

create or replace function private.enforce_member_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  sender uuid;
begin
  if tg_table_name = 'likes' then
    -- Someone writing under another person's id is refused by the insert policy (42501). Return before checking, so
    -- the refusal never reveals that other person's verification state.
    if me is not null and new.liker_id is distinct from me then return new; end if;
    perform private.require_verified(new.liker_id, false, 'liking profiles');
  elsif tg_table_name = 'messages' then
    if me is not null and new.sender_id is distinct from me then return new; end if;
    perform private.require_verified(new.sender_id, false, 'sending messages');
  elsif tg_table_name = 'call_sessions' then
    perform private.require_verified(new.caller_id, false, 'starting calls');
  elsif tg_table_name = 'booking_messages' then
    -- System messages are written by the database itself. A member's text message gets its sender from another
    -- trigger that may run after this one, so fall back to the signed-in user.
    if coalesce(new.kind, 'text') = 'text' and coalesce(new.sender_id, (select auth.uid())) is not null then
      perform private.require_verified(coalesce(new.sender_id, (select auth.uid())), false, 'sending booking messages');
    end if;
  elsif tg_table_name = 'conversations' then
    perform private.require_verified(new.member_id, false, 'messaging companions');
  elsif tg_table_name = 'conversation_messages' then
    -- As Contact Guard does on this table: a spoofed sender or someone outside the conversation learns nothing; the
    -- insert policy refuses them with 42501. A missing sender is refused by NOT NULL.
    if me is not null and (new.sender_id is distinct from me or private.conversation_peer(new.conversation_id) is null) then
      return new;
    end if;
    sender := coalesce(new.sender_id, me);
    if sender is null then return new; end if;
    if exists (select 1 from public.conversations c where c.id = new.conversation_id and c.companion_id = sender) then
      perform private.require_verified(sender, true, 'replying to members');
    else
      perform private.require_verified(sender, false, 'messaging companions');
    end if;
  end if;
  return new;
end;
$$;

create trigger b_require_verification before insert on public.conversations
  for each row execute function private.enforce_member_verification();
create trigger b_require_verification before insert on public.conversation_messages
  for each row execute function private.enforce_member_verification();
