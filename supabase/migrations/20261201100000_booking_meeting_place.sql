-- Meeting places for bookings, chosen from Google Places (or a typed public place) and seen by both participants.
--
-- Trust model: a Google place reaches the database only through the RentMate API, which looks the place up with
-- Google itself (name, address, coordinates, types) and presents the 'places' integration secret. A browser can never
-- write coordinates: bookings stay read-only for members, the proposal table has no insert/update grant, and the
-- secret-guarded RPC is the only writer. Typed ("custom") places carry a name and an address but never coordinates.
--
-- Change rules: before the companion answers, the member may replace the proposed place freely. Once a place is set,
-- either participant may propose a different one; it takes effect only when the other participant accepts. Every
-- proposal, acceptance and rejection is kept in public.booking_place_events (append-only) and announced in the booking
-- chat. Notifications never contain the address.
--
-- Google's terms allow caching coordinates for 30 days at most (place IDs indefinitely), so
-- booking_jobs_purge_place_coordinates() clears coordinates of bookings that ended more than 30 days ago.

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places'));

alter table public.bookings
  add column meeting_place_kind text check (meeting_place_kind in ('google_place', 'custom')),
  add column meeting_place_id text check (char_length(meeting_place_id) between 1 and 300),
  add column meeting_place_name text check (char_length(meeting_place_name) between 2 and 160),
  add column meeting_place_address text check (char_length(meeting_place_address) between 2 and 300),
  add column meeting_lat numeric(9, 6) check (meeting_lat between -90 and 90),
  add column meeting_lng numeric(9, 6) check (meeting_lng between -180 and 180),
  add column meeting_place_type text check (char_length(meeting_place_type) <= 60),
  add column meeting_place_set_at timestamptz,
  add column meeting_place_confirmed_at timestamptz,
  add constraint bookings_meeting_place_shape check (
    meeting_place_kind is null
    or (meeting_place_kind = 'google_place' and meeting_place_id is not null and meeting_place_name is not null
        and (meeting_lat is null) = (meeting_lng is null))
    or (meeting_place_kind = 'custom' and meeting_place_id is null and meeting_lat is null and meeting_lng is null
        and meeting_place_name is not null and meeting_place_address is not null));

create table public.booking_place_proposals (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  proposed_by uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('google_place', 'custom')),
  place_id text check (char_length(place_id) between 1 and 300),
  name text not null check (char_length(name) between 2 and 160),
  address text check (char_length(address) between 2 and 300),
  lat numeric(9, 6) check (lat between -90 and 90),
  lng numeric(9, 6) check (lng between -180 and 180),
  place_type text check (char_length(place_type) <= 60),
  status text not null default 'pending' check (status in ('pending', 'accepted', 'rejected', 'withdrawn', 'superseded')),
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  decided_by uuid,
  check ((kind = 'google_place' and place_id is not null) or (kind = 'custom' and place_id is null and lat is null
    and lng is null and address is not null))
);
create unique index booking_place_proposals_one_pending on public.booking_place_proposals (booking_id)
  where status = 'pending';
create index booking_place_proposals_booking on public.booking_place_proposals (booking_id, created_at desc);
alter table public.booking_place_proposals enable row level security;
create policy "Participants read their booking's place proposals" on public.booking_place_proposals
  for select to authenticated using (exists (
    select 1 from public.bookings b where b.id = booking_id
      and (select auth.uid()) in (b.member_id, b.companion_id)));
revoke all on public.booking_place_proposals from anon, authenticated;
grant select on public.booking_place_proposals to authenticated;

-- Append-only audit trail of every meeting-place decision.
create table public.booking_place_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.bookings (id) on delete cascade,
  actor uuid,
  action text not null check (action in ('set', 'proposed', 'accepted', 'rejected', 'withdrawn', 'confirmed')),
  proposal_id uuid references public.booking_place_proposals (id) on delete set null,
  place_name text check (char_length(place_name) <= 160),
  place_address text check (char_length(place_address) <= 300),
  created_at timestamptz not null default now()
);
create index booking_place_events_booking on public.booking_place_events (booking_id, id);
alter table public.booking_place_events enable row level security;
create policy "Participants read their booking's place history" on public.booking_place_events
  for select to authenticated using (exists (
    select 1 from public.bookings b where b.id = booking_id
      and (select auth.uid()) in (b.member_id, b.companion_id)));
create policy "Staff read place history" on public.booking_place_events
  for select to authenticated using (private.has_role('moderator'));
revoke all on public.booking_place_events from anon, authenticated;
grant select on public.booking_place_events to authenticated;

create function private.block_place_event_changes()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Meeting-place history cannot be changed.' using errcode = '42501';
end;
$$;
create trigger booking_place_events_append_only before update or delete on public.booking_place_events
  for each row execute function private.block_place_event_changes();

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review',
  'booking_no_show', 'booking_place'));

alter table private.booking_job_runs drop constraint booking_job_runs_job_check;
alter table private.booking_job_runs add constraint booking_job_runs_job_check
  check (job in ('expire', 'settle', 'review', 'no_show', 'place_purge'));

-- Writes the agreed place onto the booking (only ever called from the functions below).
create function private.apply_booking_place(p_booking uuid, p public.booking_place_proposals)
returns void
language sql
security definer
set search_path = ''
as $$
  update public.bookings set
    meeting_place_kind = p.kind,
    meeting_place_id = p.place_id,
    meeting_place_name = p.name,
    meeting_place_address = p.address,
    meeting_lat = p.lat,
    meeting_lng = p.lng,
    meeting_place_type = p.place_type,
    meeting_point = left(p.name || coalesce(', ' || p.address, ''), 120),
    meeting_place_set_at = now(),
    meeting_place_confirmed_at = case when status in ('accepted', 'completed') then now() end
  where id = p_booking;
$$;
revoke execute on function private.apply_booking_place(uuid, public.booking_place_proposals) from public, anon, authenticated;

/**
 * Proposes a meeting place. Called by the RentMate API with the caller's own session (auth.uid() is the participant)
 * and the 'places' secret, after the API verified a Google place with Google. Returns the proposal id.
 * The member's place on a booking the companion has not answered yet is applied at once; anything else waits for the
 * other participant.
 */
create function public.booking_propose_place(
  p_secret text, p_booking uuid, p_kind text, p_place_id text, p_name text, p_address text,
  p_lat numeric, p_lng numeric, p_place_type text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  bk public.bookings;
  pr public.booking_place_proposals;
  direct boolean;
  label text := left(btrim(coalesce(p_name, '')), 160);
begin
  if not private.integration_secret_ok('places', p_secret) then
    raise exception 'Places are not configured.' using errcode = '42501';
  end if;
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  select * into bk from public.bookings where id = p_booking for update;
  if not found or me not in (bk.member_id, bk.companion_id) then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.status not in ('requested', 'pending', 'accepted') or bk.starts_at < now() then
    raise exception 'The meeting place can only change before the booking starts.' using errcode = 'P0001';
  end if;
  if p_kind not in ('google_place', 'custom') then raise exception 'Unknown place kind.' using errcode = '22023'; end if;
  if p_kind = 'custom' and (p_lat is not null or p_lng is not null or p_place_id is not null) then
    raise exception 'A typed place cannot carry coordinates.' using errcode = '22023';
  end if;
  if private.contact_info(label || ' ' || coalesce(p_address, ''), false) is not null then
    raise exception 'For everyone''s safety, place names cannot include contact details or links.'
      using errcode = '23514';
  end if;

  direct := me = bk.member_id and bk.status in ('requested', 'pending');
  -- A newer proposal from the same person replaces their own pending one.
  update public.booking_place_proposals set status = 'superseded', decided_at = now(), decided_by = me
    where booking_id = p_booking and status = 'pending' and (proposed_by = me or direct);
  if exists (select 1 from public.booking_place_proposals where booking_id = p_booking and status = 'pending') then
    raise exception 'Answer the other person''s place suggestion first.' using errcode = 'P0001';
  end if;

  insert into public.booking_place_proposals (booking_id, proposed_by, kind, place_id, name, address, lat, lng,
    place_type, status, decided_at, decided_by)
  values (p_booking, me, p_kind, nullif(p_place_id, ''), label, nullif(btrim(coalesce(p_address, '')), ''),
    round(p_lat, 6), round(p_lng, 6), nullif(p_place_type, ''),
    case when direct then 'accepted' else 'pending' end, case when direct then now() end,
    case when direct then me end)
  returning * into pr;

  insert into public.booking_place_events (booking_id, actor, action, proposal_id, place_name, place_address)
    values (p_booking, me, case when direct then 'set' else 'proposed' end, pr.id, pr.name, pr.address);
  if direct then
    perform private.apply_booking_place(p_booking, pr);
    perform private.booking_system_message(p_booking, 'Meeting place set: ' || pr.name || '.');
    perform private.notify(bk.companion_id, 'booking_place', 'Meeting place update',
      'Open RentMate to see where to meet.', p_booking);
  else
    perform private.booking_system_message(p_booking, 'New meeting place suggested: ' || pr.name
      || '. It changes only if accepted.');
    perform private.notify(case when me = bk.member_id then bk.companion_id else bk.member_id end, 'booking_place',
      'Meeting place suggestion', 'Open RentMate to review a new meeting place.', p_booking);
  end if;
  return pr.id;
end;
$$;
revoke execute on function public.booking_propose_place(text, uuid, text, text, text, text, numeric, numeric, text)
  from public;
grant execute on function public.booking_propose_place(text, uuid, text, text, text, text, numeric, numeric, text)
  to authenticated;

/** The other participant accepts or rejects a pending place; the proposer may withdraw it. */
create function public.booking_answer_place(p_proposal uuid, p_action text)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := auth.uid();
  pr public.booking_place_proposals;
  bk public.bookings;
  other uuid;
begin
  if p_action not in ('accept', 'reject', 'withdraw') then
    raise exception 'Unknown action.' using errcode = '22023';
  end if;
  select * into pr from public.booking_place_proposals where id = p_proposal for update;
  if not found then raise exception 'Suggestion not found.' using errcode = '42501'; end if;
  select * into bk from public.bookings where id = pr.booking_id for update;
  if me is null or me not in (bk.member_id, bk.companion_id) then
    raise exception 'Suggestion not found.' using errcode = '42501';
  end if;
  if pr.status <> 'pending' then return pr.status; end if;
  if p_action = 'withdraw' and me <> pr.proposed_by then
    raise exception 'Only the person who suggested it can withdraw it.' using errcode = '42501';
  end if;
  if p_action <> 'withdraw' and me = pr.proposed_by then
    raise exception 'The other person answers this suggestion.' using errcode = '42501';
  end if;
  if p_action = 'accept' and (bk.status not in ('requested', 'pending', 'accepted') or bk.starts_at < now()) then
    raise exception 'The meeting place can only change before the booking starts.' using errcode = 'P0001';
  end if;

  update public.booking_place_proposals set
    status = case p_action when 'accept' then 'accepted' when 'reject' then 'rejected' else 'withdrawn' end,
    decided_at = now(), decided_by = me
  where id = p_proposal returning * into pr;
  insert into public.booking_place_events (booking_id, actor, action, proposal_id, place_name, place_address)
    values (pr.booking_id, me, pr.status, pr.id, pr.name, pr.address);
  other := case when me = bk.member_id then bk.companion_id else bk.member_id end;
  if p_action = 'accept' then
    perform private.apply_booking_place(pr.booking_id, pr);
    perform private.booking_system_message(pr.booking_id, 'Meeting place changed to ' || pr.name || '.');
    perform private.notify(other, 'booking_place', 'Meeting place update', 'Open RentMate to see where to meet.',
      pr.booking_id);
  elsif p_action = 'reject' then
    perform private.booking_system_message(pr.booking_id, 'The suggested place was declined; the meeting place is unchanged.');
    perform private.notify(other, 'booking_place', 'Meeting place update', 'Open RentMate for details.', pr.booking_id);
  end if;
  return pr.status;
end;
$$;
revoke execute on function public.booking_answer_place(uuid, text) from public;
grant execute on function public.booking_answer_place(uuid, text) to authenticated;

-- When the companion accepts, the place on the booking becomes the confirmed place for both participants.
create function private.confirm_booking_place()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if new.status = 'accepted' and old.status is distinct from 'accepted' and new.meeting_place_name is not null then
    new.meeting_place_confirmed_at := now();
    insert into public.booking_place_events (booking_id, actor, action, place_name, place_address)
      values (new.id, auth.uid(), 'confirmed', new.meeting_place_name, new.meeting_place_address);
  end if;
  return new;
end;
$$;
create trigger booking_place_confirm before update of status on public.bookings
  for each row execute function private.confirm_booking_place();

/** Clears cached Google coordinates 30 days after a booking ends (Google Maps Platform caching limit). */
create function public.booking_jobs_purge_place_coordinates(p_secret text)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare n int;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  update public.bookings set meeting_lat = null, meeting_lng = null
    where meeting_lat is not null and ends_at < now() - interval '30 days';
  get diagnostics n = row_count;
  update public.booking_place_proposals p set lat = null, lng = null
    from public.bookings b
    where b.id = p.booking_id and p.lat is not null and b.ends_at < now() - interval '30 days';
  insert into private.booking_job_runs (job, affected) values ('place_purge', n);
  return n;
end;
$$;
revoke execute on function public.booking_jobs_purge_place_coordinates(text) from public;
grant execute on function public.booking_jobs_purge_place_coordinates(text) to anon, authenticated;
