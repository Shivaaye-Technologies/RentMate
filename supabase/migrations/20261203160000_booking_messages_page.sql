-- One history contract for the booking chat on the website and the Android app. Append-only.
--
-- public.booking_messages_page returns one page of a booking's chat, NEWEST FIRST, under the caller's own row-level
-- security (security invoker: participants only, exactly as a direct select). Order is (created_at desc, id desc), a
-- total order, so messages that share a timestamp (a booking and its automatic notice are written in one transaction)
-- are never skipped or repeated between pages. The cursor is the (created_at, id) of the OLDEST message the client
-- already has; with no cursor the newest page is returned. Pages hold 1..100 messages (default 50).
-- docs/BOOKING_CHAT_HISTORY.md describes the full policy. Nothing is stored, changed or deleted.

create index booking_messages_booking_time_id
  on public.booking_messages (booking_id, created_at desc, id desc);

create function public.booking_messages_page(
  p_booking uuid,
  p_before_created_at timestamptz default null,
  p_before_id uuid default null,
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
  if (p_before_created_at is null) <> (p_before_id is null) then
    raise exception 'A history cursor needs both created_at and id.' using errcode = '22023';
  end if;
  return query
    select m.id, m.booking_id, m.sender_id, m.kind, m.body, m.created_at
    from public.booking_messages m
    where m.booking_id = p_booking
      and (p_before_created_at is null or (m.created_at, m.id) < (p_before_created_at, p_before_id))
    order by m.created_at desc, m.id desc
    limit least(greatest(coalesce(p_limit, 50), 1), 100);
end;
$$;
revoke execute on function public.booking_messages_page(uuid, timestamptz, uuid, integer) from public, anon;
grant execute on function public.booking_messages_page(uuid, timestamptz, uuid, integer) to authenticated;
