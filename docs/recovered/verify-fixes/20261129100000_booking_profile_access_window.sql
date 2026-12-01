-- Bound full-profile access to the active booking lifecycle and dispute window.
-- Historical resolved disputes cannot be reconstructed reliably; without this timestamp they use completed_at
-- (when present) as a conservative fallback. New moderator resolutions always record the exact resolution time.

alter table public.bookings add column dispute_resolved_at timestamptz;

create or replace function private.can_read_profile(p_other uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select (select auth.uid()) is not null and (
    p_other = (select auth.uid())
    or (
      not private.blocked_either(p_other)
      and (
        private.has_role('moderator')
        or (
          not exists (select 1 from public.profiles p where p.id = p_other and p.hidden)
          and (
            exists (select 1 from public.likes l
                    where (l.liker_id = (select auth.uid()) and l.liked_id = p_other)
                       or (l.liker_id = p_other and l.liked_id = (select auth.uid())))
            or exists (select 1 from public.matches m
                       where (m.user_a = (select auth.uid()) and m.user_b = p_other)
                          or (m.user_b = (select auth.uid()) and m.user_a = p_other))
            or exists (
              select 1
              from public.bookings b
              where ((b.member_id = (select auth.uid()) and b.companion_id = p_other)
                  or (b.companion_id = (select auth.uid()) and b.member_id = p_other))
                and case b.status
                  when 'requested' then b.starts_at > now()
                  when 'pending' then b.starts_at > now()
                  when 'accepted' then now() < b.ends_at + make_interval(hours => coalesce((
                    select s.dispute_window_hours from public.booking_token_settings s where s.id = 1
                  ), 24))
                  when 'completed' then
                    coalesce(b.dispute_resolved_at, b.completed_at) is not null
                    and now() < coalesce(b.dispute_resolved_at, b.completed_at)
                      + make_interval(hours => coalesce((
                        select s.dispute_window_hours from public.booking_token_settings s where s.id = 1
                      ), 24))
                  when 'cancelled' then
                    b.dispute_resolved_at is not null
                    and now() < b.dispute_resolved_at + make_interval(hours => coalesce((
                      select s.dispute_window_hours from public.booking_token_settings s where s.id = 1
                    ), 24))
                  when 'disputed' then true
                  else false
                end
            )
          )
        )
      )
    )
  );
$$;
revoke execute on function private.can_read_profile(uuid) from public, anon;
grant execute on function private.can_read_profile(uuid) to authenticated;

-- A new dispute is unresolved; clear any stale resolution marker defensively.
create or replace function public.booking_dispute(p_booking uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
begin
  if char_length(coalesce(btrim(p_reason), '')) < 10 then
    raise exception 'Please describe what happened (at least 10 characters).' using errcode = '22023';
  end if;
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or (bk.member_id is distinct from me and bk.companion_id is distinct from me) then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if not ((bk.status = 'accepted' and bk.starts_at <= now())
          or (bk.status = 'completed' and bk.completed_at > now() - interval '7 days')) then
    raise exception 'This booking cannot be disputed.' using errcode = 'P0001';
  end if;
  update public.bookings set status = 'disputed', dispute_reason = left(p_reason, 1000),
    dispute_resolved_at = null, updated_at = now() where id = p_booking;
  perform private.booking_log(p_booking, bk.status, 'disputed', p_reason);
  perform private.notify(case when me = bk.member_id then bk.companion_id else bk.member_id end,
    'booking_disputed', 'Booking disputed', format('%s · %s', bk.service_title, bk.reference), p_booking);
end;
$$;
create or replace function public.admin_resolve_dispute(p_booking uuid, p_outcome text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  bk public.bookings;
begin
  perform private.require_role('moderator');
  if p_outcome not in ('completed', 'cancelled') then
    raise exception 'Outcome must be completed or cancelled.' using errcode = '22023';
  end if;
  select * into bk from public.bookings where id = p_booking for update;
  if bk.status is distinct from 'disputed' then
    raise exception 'This booking is not disputed.' using errcode = 'P0001';
  end if;
  update public.bookings set status = p_outcome, dispute_resolved_at = now(), updated_at = now(),
    completed_at = case when p_outcome = 'completed' then coalesce(completed_at, now()) else completed_at end
  where id = p_booking;
  perform private.booking_log(p_booking, 'disputed', p_outcome, p_note);
  perform private.log_action('dispute_' || p_outcome, 'booking', p_booking::text, p_note, '{}');
  perform private.notify(bk.member_id, 'dispute_resolved', 'Dispute resolved', coalesce(p_note, ''), p_booking);
  perform private.notify(bk.companion_id, 'dispute_resolved', 'Dispute resolved', coalesce(p_note, ''), p_booking);
end;
$$;
create or replace function public.admin_decide_settled_dispute(p_booking uuid, p_action text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  bk public.bookings;
  h public.booking_token_holds;
  e public.creator_booking_earnings;
  c public.platform_commission_entries;
  entry bigint;
  msg text;
begin
  perform private.require_role('admin');
  if p_action is null or p_action not in ('reverse', 'uphold') then
    raise exception 'Action must be reverse or uphold.' using errcode = '22023';
  end if;
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record a reason (at least 5 characters).' using errcode = '22023';
  end if;
  select * into bk from public.bookings where id = p_booking for update;
  select * into h from public.booking_token_holds where booking_id = p_booking for update;
  if bk.id is null or h.booking_id is null or bk.status <> 'disputed' or h.status <> 'settled' then
    raise exception 'Only disputed bookings whose tokens already settled can be decided here.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.booking_settlement_reversals r where r.booking_id = p_booking) then
    raise exception 'This settlement was already reversed.' using errcode = 'P0001';
  end if;

  if p_action = 'uphold' then
    update public.bookings set status = 'completed', dispute_resolved_at = now(), updated_at = now()
      where id = p_booking;
    perform private.booking_log(p_booking, 'disputed', 'completed', 'Dispute reviewed: outcome upheld');
    msg := 'The dispute was reviewed and the booking stays completed.';
  else
    select * into e from public.creator_booking_earnings where booking_id = p_booking;
    select * into c from public.platform_commission_entries where booking_id = p_booking;
    if e.booking_id is null or c.booking_id is null or bk.member_id is null then
      raise exception 'This booking cannot be reversed (its records are incomplete). Escalate it.' using errcode = 'P0001';
    end if;
    entry := private.ledger_post(bk.member_id, e.tokens + c.commission_tokens, 'booking_refund', 'booking',
                                 p_booking::text, 'booking_reversal:' || p_booking, (select auth.uid()));
    insert into public.booking_settlement_reversals (booking_id, member_tokens_refunded, creator_tokens_reversed,
                                                     commission_tokens_reversed, ledger_entry, note, actor)
    values (p_booking, e.tokens + c.commission_tokens, e.tokens, c.commission_tokens, entry, left(btrim(p_note), 300),
            (select auth.uid()));
    insert into public.booking_token_hold_events (booking_id, event, tokens, ledger_entry, note, actor)
    values (p_booking, 'reversed', e.tokens + c.commission_tokens, entry, left(p_note, 300), (select auth.uid()));
    update public.bookings set status = 'cancelled', dispute_resolved_at = now(),
      cancelled_by = (select auth.uid()),
      cancel_reason = left('Settlement reversed after review: ' || p_note, 500), updated_at = now()
    where id = p_booking;
    perform private.booking_log(p_booking, 'disputed', 'cancelled', 'Dispute reviewed: settlement reversed');
    msg := 'The dispute was reviewed and the member''s tokens were returned.';
  end if;
  perform private.booking_system_message(p_booking, msg);
  perform private.notify(bk.member_id, 'dispute_resolved', 'Dispute resolved',
    format('%s · %s', bk.service_title, bk.reference), p_booking);
  perform private.notify(bk.companion_id, 'dispute_resolved', 'Dispute resolved',
    format('%s · %s', bk.service_title, bk.reference), p_booking);
  perform private.log_action('booking_settled_dispute_' || p_action, 'booking', p_booking::text, p_note);
end;
$$;
revoke execute on function public.admin_decide_settled_dispute(uuid, text, text) from public, anon;
grant execute on function public.admin_decide_settled_dispute(uuid, text, text) to authenticated;
