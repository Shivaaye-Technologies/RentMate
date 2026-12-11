-- Rollback for 20261212090000_contact_guard_remaining_channels.sql. NOT a migration. Run by hand only after review,
-- through scripts/rollback/run-rollback.sh (one transaction, ON_ERROR_STOP, checked history delete).
-- Removes the contact checks from marketplace chat (public.conversation_messages), reviews (public.reviews) and
-- live-room chat (public.live_chat_messages): drops the five triggers and the two trigger functions that migration
-- added. Contact guard version 14 and every other trigger on those tables (the adult-content checks, the live chat
-- rate limit) are untouched. No data changes. The apps' pre-send check stays and still refuses contact details before
-- sending, so roll the apps back too if the difference matters. The supabase_migrations row is NOT removed here.
begin;

drop trigger reject_split_contact on public.live_chat_messages;
drop trigger reject_contact_info on public.live_chat_messages;
drop trigger reject_contact_info on public.reviews;
drop trigger reject_split_contact on public.conversation_messages;
drop trigger reject_contact_info on public.conversation_messages;
drop function private.reject_channel_split_contact();
drop function private.reject_channel_contact();

commit;
