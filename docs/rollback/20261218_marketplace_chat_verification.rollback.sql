-- Rollback for supabase/migrations/20261218100000_marketplace_chat_verification.sql. Run by hand as the owner.
-- Removes the two marketplace-chat triggers and restores private.enforce_member_verification exactly as
-- 20261203130000_audit_fixes defined it. No data is touched.
begin;

drop trigger b_require_verification on public.conversation_messages;
drop trigger b_require_verification on public.conversations;

create or replace function private.enforce_member_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'likes' then
    perform private.require_verified(new.liker_id, false, 'liking profiles');
  elsif tg_table_name = 'messages' then
    perform private.require_verified(new.sender_id, false, 'sending messages');
  elsif tg_table_name = 'call_sessions' then
    perform private.require_verified(new.caller_id, false, 'starting calls');
  elsif tg_table_name = 'booking_messages' then
    -- System messages are written by the database itself. A member's text message gets its sender from another
    -- trigger that may run after this one, so fall back to the signed-in user.
    if coalesce(new.kind, 'text') = 'text' and coalesce(new.sender_id, (select auth.uid())) is not null then
      perform private.require_verified(coalesce(new.sender_id, (select auth.uid())), false, 'sending booking messages');
    end if;
  end if;
  return new;
end;
$$;

commit;
