-- Booking chat catch-up: messages NEWER than a cursor, for both apps. Append-only.
--
-- booking_messages_page (20261203160000) pages backwards from the newest message. After a dropped realtime
-- subscription, a reconnect or an Android app returning to the foreground, an app must fetch everything it missed.
-- public.booking_messages_after returns messages strictly after (created_at, id), OLDEST FIRST, 1..100 rows, under the
-- caller's own row-level security (security invoker: participants only). Same total order as booking_messages_page,
-- so the two never disagree. Reads only; nothing is stored, changed or deleted. Uses the index from 20261203160000.
-- docs/BOOKING_CHAT_HISTORY.md describes how the apps use it.

create function public.booking_messages_after(
  p_booking uuid,
  p_after_created_at timestamptz,
  p_after_id uuid,
  p_limit integer default 50
)
returns table (id uuid, booking_id uuid, sender_id uuid, kind text, body text, created_at timestamptz)
language plpgsql
stable
security invoker
set search_path = ''
as $$
begin
  if p_booking is null then
    raise exception 'A booking is required.' using errcode = '22023';
  end if;
  if p_after_created_at is null or p_after_id is null then
    raise exception 'A catch-up cursor needs both created_at and id.' using errcode = '22023';
  end if;
  return query
    select m.id, m.booking_id, m.sender_id, m.kind, m.body, m.created_at
    from public.booking_messages m
    where m.booking_id = p_booking
      and (m.created_at, m.id) > (p_after_created_at, p_after_id)
    order by m.created_at asc, m.id asc
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;
revoke execute on function public.booking_messages_after(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.booking_messages_after(uuid, timestamptz, uuid, integer) to authenticated;
