-- Rollback for 20261203190000_booking_messages_after.sql. Run only with explicit approval.
-- Removes the chat catch-up function. Apps that call it fall back to reloading the newest page. No messages are read,
-- changed or deleted.
begin;
drop function if exists public.booking_messages_after(uuid, timestamptz, uuid, integer);
commit;
