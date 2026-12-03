-- Companion earnings ledger, platform revenue ledger and gifts (RENTMATE_WEB_REMAINING_WORK.md §3.3; F-10/F-11).
--
-- Three separate ledgers, never mixed:
--   * public.token_ledger            members' spendable tokens (existing);
--   * public.creator_earnings_ledger companions' earnings in tokens: available, reserved for a withdrawal, paid out;
--   * public.platform_revenue_ledger RentMate's commission.
-- Earnings are not tokens: they can never be spent, gifted or transferred, only withdrawn (off; next migration).
-- Existing booking earnings and commission are copied in once, and triggers keep both new ledgers in step with
-- booking settlement and reversal, so no existing function changes.
--
-- A gift is a purchase of a catalogue item for a companion, not a transfer: the sender's wallet is debited, the
-- companion's earnings are credited (minus commission), and the commission goes to platform revenue. Prices and
-- commission come from two-person-approved catalogue versions, and every gift keeps an immutable snapshot.
-- Gifts follow the booking sandbox: off by default, testers only, and live gifts are locked off.

-- ---------- Ledgers ----------
create table public.creator_earnings_accounts (
  creator_id uuid primary key,  -- no foreign key, kept for accounting
  available bigint not null default 0,  -- may go below zero only by a clawback (reversal after payout)
  reserved bigint not null default 0 check (reserved >= 0),
  paid_out bigint not null default 0 check (paid_out >= 0),
  updated_at timestamptz not null default now()
);

create table public.creator_earnings_ledger (
  id bigint generated always as identity primary key,
  creator_id uuid not null,
  available_delta bigint not null default 0,
  reserved_delta bigint not null default 0,
  paid_delta bigint not null default 0,
  available_after bigint not null,
  reserved_after bigint not null check (reserved_after >= 0),
  paid_after bigint not null check (paid_after >= 0),
  reason text not null check (reason in ('booking_earning', 'booking_reversal', 'gift_earning', 'gift_reversal',
                                         'withdrawal_reserve', 'withdrawal_release', 'withdrawal_paid')),
  ref_type text not null check (ref_type in ('booking', 'gift', 'withdrawal')),
  ref_id text not null check (char_length(ref_id) between 1 and 120),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 160),
  actor uuid,
  created_at timestamptz not null default now(),
  constraint moves_something check (available_delta <> 0 or reserved_delta <> 0 or paid_delta <> 0)
);
create index creator_earnings_ledger_creator on public.creator_earnings_ledger (creator_id, id desc);
create trigger append_only before update or delete on public.creator_earnings_ledger
  for each row execute function private.accounting_append_only();

create table public.platform_revenue_ledger (
  id bigint generated always as identity primary key,
  source_type text not null check (source_type in ('booking', 'booking_reversal', 'gift', 'gift_reversal')),
  source_id text not null check (char_length(source_id) between 1 and 120),
  tokens bigint not null check (tokens <> 0),
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 160),
  created_at timestamptz not null default now()
);
create trigger append_only before update or delete on public.platform_revenue_ledger
  for each row execute function private.accounting_append_only();

alter table public.creator_earnings_accounts enable row level security;
alter table public.creator_earnings_ledger enable row level security;
alter table public.platform_revenue_ledger enable row level security;
revoke all on public.creator_earnings_accounts, public.creator_earnings_ledger, public.platform_revenue_ledger
  from public, anon, authenticated;
grant select on public.creator_earnings_accounts, public.creator_earnings_ledger to authenticated;
create policy own_earnings on public.creator_earnings_accounts for select to authenticated
  using (creator_id = (select auth.uid()));
create policy own_earnings_ledger on public.creator_earnings_ledger for select to authenticated
  using (creator_id = (select auth.uid()));

-- The only writer of creator earnings. Locks the account; replays of the same key return the first entry.
create function private.earnings_post(p_creator uuid, p_available bigint, p_reserved bigint, p_paid bigint,
                                      p_reason text, p_ref_type text, p_ref_id text, p_key text, p_actor uuid default null)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  a public.creator_earnings_accounts;
  prior public.creator_earnings_ledger;
  entry bigint;
begin
  if p_creator is null or p_key is null
     or (coalesce(p_available, 0) = 0 and coalesce(p_reserved, 0) = 0 and coalesce(p_paid, 0) = 0) then
    raise exception 'Invalid earnings entry.' using errcode = '22023';
  end if;
  insert into public.creator_earnings_accounts (creator_id) values (p_creator) on conflict (creator_id) do nothing;
  select * into a from public.creator_earnings_accounts where creator_id = p_creator for update;
  select * into prior from public.creator_earnings_ledger where idempotency_key = p_key;
  if prior.id is not null then
    if prior.creator_id <> p_creator or prior.reason <> p_reason or prior.available_delta <> coalesce(p_available, 0)
       or prior.reserved_delta <> coalesce(p_reserved, 0) or prior.paid_delta <> coalesce(p_paid, 0) then
      raise exception 'This idempotency key was already used for a different entry.' using errcode = '23505';
    end if;
    return prior.id;
  end if;
  -- Only a reversal may take available earnings below zero (a clawback after a payout); withdrawals never can.
  if a.available + coalesce(p_available, 0) < 0 and p_reason not in ('booking_reversal', 'gift_reversal') then
    raise exception 'Not enough available earnings.' using errcode = 'P0001';
  end if;
  insert into public.creator_earnings_ledger (creator_id, available_delta, reserved_delta, paid_delta, available_after,
                                              reserved_after, paid_after, reason, ref_type, ref_id, idempotency_key, actor)
  values (p_creator, coalesce(p_available, 0), coalesce(p_reserved, 0), coalesce(p_paid, 0),
          a.available + coalesce(p_available, 0), a.reserved + coalesce(p_reserved, 0), a.paid_out + coalesce(p_paid, 0),
          p_reason, p_ref_type, p_ref_id, p_key, p_actor)
  returning id into entry;
  update public.creator_earnings_accounts
     set available = a.available + coalesce(p_available, 0), reserved = a.reserved + coalesce(p_reserved, 0),
         paid_out = a.paid_out + coalesce(p_paid, 0), updated_at = now()
   where creator_id = p_creator;
  return entry;
end;
$$;
revoke execute on function private.earnings_post(uuid, bigint, bigint, bigint, text, text, text, text, uuid)
  from public, anon, authenticated;

create function private.revenue_post(p_source text, p_id text, p_tokens bigint, p_key text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  if coalesce(p_tokens, 0) = 0 then return; end if;
  insert into public.platform_revenue_ledger (source_type, source_id, tokens, idempotency_key)
  values (p_source, p_id, p_tokens, p_key)
  on conflict (idempotency_key) do nothing;
end;
$$;
revoke execute on function private.revenue_post(text, text, bigint, text) from public, anon, authenticated;

-- Booking settlement and reversal feed the new ledgers (existing functions are unchanged).
create function private.booking_earnings_to_ledgers()
returns trigger language plpgsql security definer set search_path = ''
as $$
declare
  creator uuid;
begin
  if tg_table_name = 'creator_booking_earnings' then
    if new.tokens > 0 then
      perform private.earnings_post(new.creator_id, new.tokens, 0, 0, 'booking_earning', 'booking', new.booking_id::text,
                                    'booking_earning:' || new.booking_id);
    end if;
  elsif tg_table_name = 'platform_commission_entries' then
    perform private.revenue_post('booking', new.booking_id::text, new.commission_tokens,
                                 'booking_commission:' || new.booking_id);
  elsif tg_table_name = 'booking_settlement_reversals' then
    select e.creator_id into creator from public.creator_booking_earnings e where e.booking_id = new.booking_id;
    if new.creator_tokens_reversed > 0 and creator is not null then
      perform private.earnings_post(creator, -new.creator_tokens_reversed, 0, 0, 'booking_reversal', 'booking',
                                    new.booking_id::text, 'booking_reversal:' || new.booking_id, new.actor);
    end if;
    perform private.revenue_post('booking_reversal', new.booking_id::text, -new.commission_tokens_reversed,
                                 'booking_commission_reversal:' || new.booking_id);
  end if;
  return new;
end;
$$;
revoke execute on function private.booking_earnings_to_ledgers() from public, anon, authenticated;
create trigger to_ledgers after insert on public.creator_booking_earnings
  for each row execute function private.booking_earnings_to_ledgers();
create trigger to_ledgers after insert on public.platform_commission_entries
  for each row execute function private.booking_earnings_to_ledgers();
create trigger to_ledgers after insert on public.booking_settlement_reversals
  for each row execute function private.booking_earnings_to_ledgers();

-- Copy what already exists, once, in booking order (reversals after their earnings).
do $$
declare
  x record;
begin
  for x in select * from public.creator_booking_earnings where tokens > 0 order by id loop
    perform private.earnings_post(x.creator_id, x.tokens, 0, 0, 'booking_earning', 'booking', x.booking_id::text,
                                  'booking_earning:' || x.booking_id);
  end loop;
  for x in select * from public.platform_commission_entries order by id loop
    perform private.revenue_post('booking', x.booking_id::text, x.commission_tokens, 'booking_commission:' || x.booking_id);
  end loop;
  for x in select r.*, e.creator_id from public.booking_settlement_reversals r
           join public.creator_booking_earnings e on e.booking_id = r.booking_id order by r.id loop
    if x.creator_tokens_reversed > 0 then
      perform private.earnings_post(x.creator_id, -x.creator_tokens_reversed, 0, 0, 'booking_reversal', 'booking',
                                    x.booking_id::text, 'booking_reversal:' || x.booking_id, x.actor);
    end if;
    perform private.revenue_post('booking_reversal', x.booking_id::text, -x.commission_tokens_reversed,
                                 'booking_commission_reversal:' || x.booking_id);
  end loop;
end $$;

-- ---------- Gifts ----------
alter table public.token_ledger drop constraint token_ledger_reason_check;
alter table public.token_ledger add constraint token_ledger_reason_check check (reason in (
  'registration_bonus', 'like', 'message', 'voice_call', 'video_call', 'admin_adjustment', 'refund',
  'booking_hold', 'booking_refund', 'sandbox_grant', 'token_purchase', 'purchase_reversal',
  'gift_purchase', 'gift_refund'));

create table public.gift_settings (
  id smallint primary key default 1 check (id = 1),
  sandbox_enabled boolean not null default false,
  live_enabled boolean not null default false,
  daily_sender_cap int not null default 20 check (daily_sender_cap between 1 and 1000),
  daily_pair_cap int not null default 5 check (daily_pair_cap between 1 and 100),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- Live gifts need the same legal, tax and store approvals as live token spend (F-10, F-24).
  constraint live_gifts_off check (not live_enabled)
);
insert into public.gift_settings (id) values (1);
alter table public.gift_settings enable row level security;
revoke all on public.gift_settings from public, anon, authenticated;

-- Each change is a new version; it applies only after a second admin approves it.
create table public.gift_catalog_versions (
  id bigint generated always as identity primary key,
  gift_key text not null check (gift_key ~ '^[a-z][a-z0-9_]{2,39}$'),
  name text not null check (char_length(btrim(name)) between 2 and 40),
  token_price int not null check (token_price between 1 and 100000),
  commission_pct numeric(5, 2) not null check (commission_pct between 0 and 50),
  active boolean not null,
  effective_from timestamptz not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 300),
  proposed_by uuid not null,
  proposed_at timestamptz not null default now(),
  status text not null default 'proposed' check (status in ('proposed', 'approved', 'rejected')),
  decided_by uuid,
  decided_at timestamptz,
  constraint second_person check (decided_by is null or decided_by <> proposed_by),
  constraint decided_together check ((status = 'proposed') = (decided_by is null))
);
alter table public.gift_catalog_versions enable row level security;
revoke all on public.gift_catalog_versions from public, anon, authenticated;

-- Versions can only move from proposed to a decision; nothing else ever changes.
create function private.gift_version_rules()
returns trigger language plpgsql set search_path = ''
as $$
begin
  if tg_op = 'DELETE' or old.status <> 'proposed'
     or (new.gift_key, new.name, new.token_price, new.commission_pct, new.active, new.effective_from, new.reason,
         new.proposed_by, new.proposed_at)
        is distinct from
        (old.gift_key, old.name, old.token_price, old.commission_pct, old.active, old.effective_from, old.reason,
         old.proposed_by, old.proposed_at) then
    raise exception 'Gift catalogue versions cannot be changed once written.' using errcode = '42501';
  end if;
  return new;
end;
$$;
revoke execute on function private.gift_version_rules() from public, anon, authenticated;
create trigger rules before update or delete on public.gift_catalog_versions
  for each row execute function private.gift_version_rules();

-- The version that applies now: the newest approved version already in effect.
create function private.current_gift(p_key text)
returns public.gift_catalog_versions language sql stable security definer set search_path = ''
as $$
  select v.* from public.gift_catalog_versions v
  where v.gift_key = p_key and v.status = 'approved' and v.effective_from <= now()
  order by v.effective_from desc, v.id desc limit 1;
$$;
revoke execute on function private.current_gift(text) from public, anon, authenticated;

create table public.gift_sends (
  id uuid primary key default gen_random_uuid(),
  sender_id uuid not null,
  recipient_id uuid not null,
  gift_key text not null,
  version_id bigint not null references public.gift_catalog_versions (id),
  context_type text not null check (context_type in ('booking', 'call', 'match')),
  context_id uuid not null,
  -- Immutable snapshot of what was charged and how it was split.
  token_price bigint not null check (token_price > 0),
  commission_pct numeric(5, 2) not null,
  commission_tokens bigint not null check (commission_tokens >= 0),
  creator_tokens bigint not null check (creator_tokens >= 0),
  ledger_entry bigint not null,
  idempotency_key text not null unique check (char_length(idempotency_key) between 8 and 160),
  created_at timestamptz not null default now(),
  constraint split_adds_up check (commission_tokens + creator_tokens = token_price),
  constraint not_to_self check (sender_id <> recipient_id)
);
create index gift_sends_sender_day on public.gift_sends (sender_id, created_at);
create index gift_sends_recipient on public.gift_sends (recipient_id, created_at desc);
create trigger append_only before update or delete on public.gift_sends
  for each row execute function private.accounting_append_only();

create table public.gift_reversals (
  gift_id uuid primary key references public.gift_sends (id),
  refund_entry bigint not null,
  note text not null check (char_length(note) between 5 and 300),
  actor uuid not null,
  created_at timestamptz not null default now()
);
create trigger append_only before update or delete on public.gift_reversals
  for each row execute function private.accounting_append_only();

alter table public.gift_sends enable row level security;
alter table public.gift_reversals enable row level security;
revoke all on public.gift_sends, public.gift_reversals from public, anon, authenticated;
grant select on public.gift_sends to authenticated;
create policy own_gifts on public.gift_sends for select to authenticated
  using ((select auth.uid()) in (sender_id, recipient_id));

-- Whether these two people share a context where a gift makes sense.
create function private.gift_context_ok(p_sender uuid, p_recipient uuid, p_type text, p_id uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case p_type
    when 'booking' then exists (select 1 from public.bookings b where b.id = p_id
                                and b.member_id = p_sender and b.companion_id = p_recipient
                                and b.status in ('accepted', 'completed'))
    when 'call' then exists (select 1 from public.call_sessions c where c.id = p_id
                             and ((c.caller_id = p_sender and c.callee_id = p_recipient)
                                  or (c.caller_id = p_recipient and c.callee_id = p_sender))
                             and c.status in ('accepted', 'ended') and c.answered_at is not null)
    when 'match' then exists (select 1 from public.matches m where m.id = p_id
                              and m.user_a = least(p_sender, p_recipient) and m.user_b = greatest(p_sender, p_recipient))
    else false
  end;
$$;
revoke execute on function private.gift_context_ok(uuid, uuid, text, uuid) from public, anon, authenticated;

create function public.send_gift(p_gift text, p_recipient uuid, p_context_type text, p_context_id uuid, p_idem text)
returns uuid language plpgsql security definer set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  s public.gift_settings;
  v public.gift_catalog_versions;
  prior public.gift_sends;
  gid uuid := gen_random_uuid();
  comm bigint;
  entry bigint;
  n int;
begin
  if me is null then raise exception 'Sign in first.' using errcode = '42501'; end if;
  if char_length(coalesce(p_idem, '')) not between 8 and 160 then
    raise exception 'Missing request key.' using errcode = '22023';
  end if;
  -- One gift per request key: a retried request returns the first result.
  select * into prior from public.gift_sends where idempotency_key = 'gift:' || me || ':' || p_idem;
  if prior.id is not null then
    if prior.sender_id <> me or prior.recipient_id <> p_recipient or prior.gift_key <> p_gift then
      raise exception 'This request key was already used for a different gift.' using errcode = '23505';
    end if;
    return prior.id;
  end if;
  select * into s from public.gift_settings where id = 1;
  if not s.sandbox_enabled then
    raise exception 'Gifts are not available yet.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles p where p.id = me and p.is_tester)
     or not exists (select 1 from public.profiles p where p.id = p_recipient and p.is_tester) then
    raise exception 'Gifts are in testing and only work between test accounts.' using errcode = 'P0001';
  end if;
  if p_recipient = me then raise exception 'You cannot send yourself a gift.' using errcode = 'P0001'; end if;
  if not exists (select 1 from public.companion_profiles c where c.user_id = p_recipient and c.status = 'approved') then
    raise exception 'Gifts can only be sent to approved companions.' using errcode = 'P0001';
  end if;
  if private.is_suspended(me) or private.is_suspended(p_recipient) then
    raise exception 'Gifts are not available for this account.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.blocks b where (b.blocker_id = me and b.blocked_id = p_recipient)
                                            or (b.blocker_id = p_recipient and b.blocked_id = me)) then
    raise exception 'You cannot send a gift to this person.' using errcode = 'P0001';
  end if;
  if not private.gift_context_ok(me, p_recipient, p_context_type, p_context_id) then
    raise exception 'Gifts can be sent during a booking, a call or a match chat with this person.' using errcode = 'P0001';
  end if;
  v := private.current_gift(p_gift);
  if v.id is null or not v.active then
    raise exception 'This gift is not available.' using errcode = 'P0001';
  end if;
  -- Daily caps, counted after locking the sender's wallet so parallel requests cannot pass together.
  insert into public.token_wallets (user_id) values (me) on conflict (user_id) do nothing;
  perform 1 from public.token_wallets w where w.user_id = me for update;
  select count(*) into n from public.gift_sends g where g.sender_id = me and g.created_at > now() - interval '24 hours';
  if n >= s.daily_sender_cap then
    raise exception 'Daily gift limit reached. Try again tomorrow.' using errcode = 'P0001';
  end if;
  select count(*) into n from public.gift_sends g
  where g.sender_id = me and g.recipient_id = p_recipient and g.created_at > now() - interval '24 hours';
  if n >= s.daily_pair_cap then
    raise exception 'Daily limit for gifts to this person reached.' using errcode = 'P0001';
  end if;

  comm := floor(v.token_price * v.commission_pct / 100);
  entry := private.ledger_post(me, -v.token_price, 'gift_purchase', 'gift', gid::text, 'gift:' || me || ':' || p_idem, me);
  insert into public.gift_sends (id, sender_id, recipient_id, gift_key, version_id, context_type, context_id,
                                 token_price, commission_pct, commission_tokens, creator_tokens, ledger_entry,
                                 idempotency_key)
  values (gid, me, p_recipient, v.gift_key, v.id, p_context_type, p_context_id, v.token_price, v.commission_pct, comm,
          v.token_price - comm, entry, 'gift:' || me || ':' || p_idem);
  if v.token_price - comm > 0 then
    perform private.earnings_post(p_recipient, v.token_price - comm, 0, 0, 'gift_earning', 'gift', gid::text,
                                  'gift_earning:' || gid);
  end if;
  perform private.revenue_post('gift', gid::text, comm, 'gift_commission:' || gid);
  -- Generic copy only: no sender name, amount or gift in the notification (lock-screen safe).
  perform private.notify(p_recipient, 'gift_received', 'You received a gift', 'Open RentMate to see it.', null);
  return gid;
end;
$$;
revoke execute on function public.send_gift(text, uuid, text, uuid, text) from public, anon;
grant execute on function public.send_gift(text, uuid, text, uuid, text) to authenticated;

-- What members can send now (approved, active, in effect).
create function public.gift_catalog()
returns table (gift_key text, name text, token_price int)
language sql stable security definer set search_path = ''
as $$
  select c.gift_key, c.name, c.token_price
  from (select distinct gift_key from public.gift_catalog_versions) k,
       lateral (select * from private.current_gift(k.gift_key)) c
  where c.id is not null and c.active
  order by c.token_price, c.gift_key;
$$;
revoke execute on function public.gift_catalog() from public, anon;
grant execute on function public.gift_catalog() to authenticated;

-- ---------- Admin ----------
create function public.admin_set_gift_sandbox(p_enabled boolean, p_daily_cap int default null, p_pair_cap int default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('admin');
  update public.gift_settings
     set sandbox_enabled = p_enabled, daily_sender_cap = coalesce(p_daily_cap, daily_sender_cap),
         daily_pair_cap = coalesce(p_pair_cap, daily_pair_cap), updated_by = (select auth.uid()), updated_at = now()
   where id = 1;
  perform private.log_action(case when p_enabled then 'gift_sandbox_on' else 'gift_sandbox_off' end, 'settings', 'gifts',
    null, jsonb_build_object('daily_cap', p_daily_cap, 'pair_cap', p_pair_cap));
end;
$$;
revoke execute on function public.admin_set_gift_sandbox(boolean, int, int) from public, anon;
grant execute on function public.admin_set_gift_sandbox(boolean, int, int) to authenticated;

create function public.admin_propose_gift(p_key text, p_name text, p_price int, p_commission numeric, p_active boolean,
                                          p_effective_from timestamptz, p_reason text)
returns bigint language plpgsql security definer set search_path = ''
as $$
declare
  vid bigint;
begin
  perform private.require_role('admin');
  insert into public.gift_catalog_versions (gift_key, name, token_price, commission_pct, active, effective_from, reason,
                                            proposed_by)
  values (p_key, btrim(p_name), p_price, p_commission, p_active, greatest(coalesce(p_effective_from, now()), now()),
          btrim(p_reason), (select auth.uid()))
  returning id into vid;
  perform private.log_action('gift_proposed', 'gift', p_key, p_reason,
    jsonb_build_object('version', vid, 'price', p_price, 'commission', p_commission, 'active', p_active));
  return vid;
end;
$$;
revoke execute on function public.admin_propose_gift(text, text, int, numeric, boolean, timestamptz, text) from public, anon;
grant execute on function public.admin_propose_gift(text, text, int, numeric, boolean, timestamptz, text) to authenticated;

create function public.admin_decide_gift(p_version bigint, p_approve boolean, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  v public.gift_catalog_versions;
begin
  perform private.require_role('admin');
  select * into v from public.gift_catalog_versions where id = p_version for update;
  if v.id is null or v.status <> 'proposed' then
    raise exception 'Only a proposed version can be decided.' using errcode = 'P0001';
  end if;
  if v.proposed_by = (select auth.uid()) then
    raise exception 'A second admin must approve this change.' using errcode = '42501';
  end if;
  update public.gift_catalog_versions
     set status = case when p_approve then 'approved' else 'rejected' end, decided_by = (select auth.uid()),
         decided_at = now()
   where id = p_version;
  perform private.log_action(case when p_approve then 'gift_approved' else 'gift_rejected' end, 'gift', v.gift_key,
    p_note, jsonb_build_object('version', p_version));
end;
$$;
revoke execute on function public.admin_decide_gift(bigint, boolean, text) from public, anon;
grant execute on function public.admin_decide_gift(bigint, boolean, text) to authenticated;

create function public.admin_list_gift_versions()
returns setof public.gift_catalog_versions language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query select * from public.gift_catalog_versions order by gift_key, id desc limit 500;
end;
$$;
revoke execute on function public.admin_list_gift_versions() from public, anon;
grant execute on function public.admin_list_gift_versions() to authenticated;

-- Refund a gift: the sender gets the tokens back, the companion's earnings and the commission are reversed. Once.
create function public.admin_reverse_gift(p_gift uuid, p_note text)
returns void language plpgsql security definer set search_path = ''
as $$
declare
  g public.gift_sends;
  entry bigint;
begin
  perform private.require_role('admin');
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record a reason (at least 5 characters).' using errcode = '22023';
  end if;
  select * into g from public.gift_sends where id = p_gift;
  if g.id is null then raise exception 'Gift not found.' using errcode = 'P0001'; end if;
  if exists (select 1 from public.gift_reversals r where r.gift_id = p_gift) then
    raise exception 'This gift was already reversed.' using errcode = 'P0001';
  end if;
  entry := private.ledger_post(g.sender_id, g.token_price, 'gift_refund', 'gift', g.id::text, 'gift_refund:' || g.id,
                               (select auth.uid()));
  if g.creator_tokens > 0 then
    perform private.earnings_post(g.recipient_id, -g.creator_tokens, 0, 0, 'gift_reversal', 'gift', g.id::text,
                                  'gift_reversal:' || g.id, (select auth.uid()));
  end if;
  perform private.revenue_post('gift_reversal', g.id::text, -g.commission_tokens, 'gift_commission_reversal:' || g.id);
  insert into public.gift_reversals (gift_id, refund_entry, note, actor)
  values (g.id, entry, left(btrim(p_note), 300), (select auth.uid()));
  perform private.log_action('gift_reversed', 'gift', g.id::text, p_note);
end;
$$;
revoke execute on function public.admin_reverse_gift(uuid, text) from public, anon;
grant execute on function public.admin_reverse_gift(uuid, text) to authenticated;

-- ---------- Reading ----------
create function public.my_earnings_summary()
returns table (available bigint, reserved bigint, paid_out bigint, booking_tokens bigint, gift_tokens bigint)
language sql stable security definer set search_path = ''
as $$
  select coalesce(a.available, 0), coalesce(a.reserved, 0), coalesce(a.paid_out, 0),
         coalesce((select sum(l.available_delta) from public.creator_earnings_ledger l
                   where l.creator_id = x.u and l.reason in ('booking_earning', 'booking_reversal')), 0)::bigint,
         coalesce((select sum(l.available_delta) from public.creator_earnings_ledger l
                   where l.creator_id = x.u and l.reason in ('gift_earning', 'gift_reversal')), 0)::bigint
  from (select (select auth.uid()) as u) x
  left join public.creator_earnings_accounts a on a.creator_id = x.u
  where x.u is not null;
$$;
revoke execute on function public.my_earnings_summary() from public, anon;
grant execute on function public.my_earnings_summary() to authenticated;

-- Every account balance equals the sum of its ledger; booking earnings and commission match the settlement records;
-- gift splits match their snapshots. Each row reports one check; ok must be true everywhere.
create function public.admin_ledger_reconciliation()
returns table (check_name text, subject text, expected bigint, actual bigint, ok boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select 'earnings_account_balance', a.creator_id::text, a.available + a.reserved + a.paid_out,
         coalesce(sum(l.available_delta + l.reserved_delta + l.paid_delta), 0)::bigint,
         a.available = coalesce(sum(l.available_delta), 0) and a.reserved = coalesce(sum(l.reserved_delta), 0)
         and a.paid_out = coalesce(sum(l.paid_delta), 0)
  from public.creator_earnings_accounts a
  left join public.creator_earnings_ledger l on l.creator_id = a.creator_id
  group by a.creator_id, a.available, a.reserved, a.paid_out
  union all
  select t.check_name, 'all', t.expected, t.actual, t.expected = t.actual
  from (
    select 'booking_earnings_total' as check_name,
           ((select coalesce(sum(e.tokens), 0) from public.creator_booking_earnings e)
            - (select coalesce(sum(r.creator_tokens_reversed), 0) from public.booking_settlement_reversals r))::bigint as expected,
           (select coalesce(sum(l.available_delta), 0) from public.creator_earnings_ledger l
            where l.reason in ('booking_earning', 'booking_reversal'))::bigint as actual
    union all
    select 'gift_earnings_total',
           ((select coalesce(sum(g.creator_tokens), 0) from public.gift_sends g)
            - (select coalesce(sum(g.creator_tokens), 0) from public.gift_sends g
               join public.gift_reversals r on r.gift_id = g.id))::bigint,
           (select coalesce(sum(l.available_delta), 0) from public.creator_earnings_ledger l
            where l.reason in ('gift_earning', 'gift_reversal'))::bigint
    union all
    select 'platform_revenue_total',
           ((select coalesce(sum(c.commission_tokens), 0) from public.platform_commission_entries c)
            - (select coalesce(sum(r.commission_tokens_reversed), 0) from public.booking_settlement_reversals r)
            + (select coalesce(sum(g.commission_tokens), 0) from public.gift_sends g)
            - (select coalesce(sum(g.commission_tokens), 0) from public.gift_sends g
               join public.gift_reversals r on r.gift_id = g.id))::bigint,
           (select coalesce(sum(p.tokens), 0) from public.platform_revenue_ledger p)::bigint
    union all
    select 'gift_wallet_net',
           ((select coalesce(sum(g.token_price), 0) from public.gift_sends g)
            - (select coalesce(sum(g.token_price), 0) from public.gift_sends g
               join public.gift_reversals r on r.gift_id = g.id))::bigint,
           (select coalesce(-sum(t.delta), 0) from public.token_ledger t
            where t.reason in ('gift_purchase', 'gift_refund'))::bigint
  ) t;
end;
$$;
revoke execute on function public.admin_ledger_reconciliation() from public, anon;
grant execute on function public.admin_ledger_reconciliation() to authenticated;
