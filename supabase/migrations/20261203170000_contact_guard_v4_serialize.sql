-- Contact guard v4, part 2: close a race in the rolling cross-message check. Append-only.
--
-- private.reject_split_contact (20261203150000) reads the sender's recent messages. Two messages sent at the same
-- moment ("98765" and "43210") ran in parallel and neither saw the other, so both were stored
-- (scripts/test-db-concurrency.sh, case 16). Each check now takes a transaction-scoped advisory lock for that sender in
-- that conversation, so the second send waits for the first to commit and then sees it. The lock never blocks other
-- senders or other conversations, and it is released when the transaction ends. Nothing else changes.

create or replace function private.reject_split_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  prior text;
  k text;
begin
  if me is null then return new; end if;
  if tg_table_name = 'booking_messages' then
    if coalesce(new.kind, 'text') <> 'text' then return new; end if;
    -- One sender's sends in one conversation are checked one at a time: a second message sent at the same moment
    -- waits here until the first commits, then sees it. Held until the end of the transaction; other senders and
    -- other conversations are never blocked.
    perform pg_advisory_xact_lock(hashtextextended('split:' || new.booking_id::text || ':' || me::text, 0));
    select string_agg(x.body, ' ' order by x.created_at) into prior from (
      select m.body, m.created_at from public.booking_messages m
      where m.booking_id = new.booking_id and m.sender_id = me and m.kind = 'text'
        and m.created_at > now() - interval '15 minutes'
      order by m.created_at desc limit 5) x;
  elsif tg_table_name = 'messages' then
    perform pg_advisory_xact_lock(hashtextextended('split:' || new.match_id::text || ':' || me::text, 0));
    select string_agg(x.body, ' ' order by x.created_at) into prior from (
      select m.body, m.created_at from public.messages m
      where m.match_id = new.match_id and m.sender_id = me
        and m.created_at > now() - interval '15 minutes'
      order by m.created_at desc limit 5) x;
  else
    return new;
  end if;
  if prior is null then return new; end if;
  k := private.contact_info(prior || ' ' || new.body);
  -- Refuse only when the new message completes it (earlier messages each passed on their own).
  if k is not null and private.contact_info(prior) is null then
    raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
      hint = 'Contact details split across messages are not allowed either.';
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_split_contact() from public, anon, authenticated;
