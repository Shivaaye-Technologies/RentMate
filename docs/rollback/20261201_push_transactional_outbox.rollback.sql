-- Rollback for 20261201140000_push_transactional_outbox.sql. NOT a migration. Run by hand only after review.
-- Removes the push outbox and its enqueue function. Any queued events are deleted with the table: they are delivery
-- bookkeeping only (no business data, no notification text), but notifications still pending are never sent.
-- Nothing calls private.enqueue_push_event yet, so no other function depends on it.

drop function if exists private.enqueue_push_event(text, uuid, text, uuid, timestamptz);
drop table if exists private.push_outbox;
