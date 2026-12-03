-- Rollback for 20261203160000_booking_messages_page.sql. Run only with explicit approval.
-- Removes the chat-history page function and its index. No messages are read, changed or deleted.
begin;
drop function if exists public.booking_messages_page(uuid, timestamptz, uuid, integer);
drop index if exists public.booking_messages_booking_time_id;
commit;
