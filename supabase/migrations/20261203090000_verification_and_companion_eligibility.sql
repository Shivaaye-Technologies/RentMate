-- Server-authoritative verification and companion eligibility (RENTMATE_WEB_REMAINING_WORK.md §2 and §3.1).
--
-- Verification facts:
--   * phone and email come only from Supabase Auth (auth.users.phone_confirmed_at / email_confirmed_at);
--   * selfie/liveness and government ID come only from a signature-verified vendor webhook (through the API with the
--     'verification' integration secret) or from an audited admin review. The browser never writes them.
--   * Only results and references are stored: no images, no full ID numbers (last four characters at most).
-- Enforcement (verification_settings.enforced) is OFF by default so testers are not locked out before vendors exist.
-- When on, the database refuses likes, messages and booking requests from unverified members, and refuses companion
-- approval, new active listings, availability and accepting bookings until the companion checks pass.
--
-- Companion Premium rule (founder rule, F-12): OFF by default and changeable only by a super admin with an approval
-- reference, because gender-based activation needs legal review. When on, a companion is bookable only with an
-- active Premium entitlement, except a companion whose KYC-verified gender is female, during the first
-- female_grace_days after their first approval (once per person). Self-declared gender never grants the exemption.
--
-- The integration secret list now also names 'discovery' (free discovery cap, not yet merged) so that migration no
-- longer needs to redefine this constraint (CLAUDE_APP_HANDOFF.md §8), plus 'payouts' and 'payments' for the
-- withdrawal and web payment phases.

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs', 'places', 'discovery', 'verification', 'payouts',
                  'payments'));

-- ---------- Settings ----------
create table public.verification_settings (
  id smallint primary key default 1 check (id = 1),
  enforced boolean not null default false,
  premium_rule_enabled boolean not null default false,
  premium_rule_approval text check (premium_rule_approval is null or char_length(btrim(premium_rule_approval)) between 5 and 300),
  female_grace_days int not null default 30 check (female_grace_days between 0 and 365),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- The Premium rule can only be on with a recorded approval reference (F-12).
  constraint premium_rule_needs_approval check (not premium_rule_enabled or premium_rule_approval is not null)
);
insert into public.verification_settings (id) values (1);
alter table public.verification_settings enable row level security;
revoke all on public.verification_settings from public, anon, authenticated;

-- ---------- Vendor and admin results ----------
create table private.user_verifications (
  user_id uuid not null references public.profiles (id) on delete cascade,
  kind text not null check (kind in ('selfie', 'government_id')),
  status text not null check (status in ('pending', 'verified', 'failed', 'expired', 'revoked')),
  provider text not null check (provider ~ '^[a-z0-9_]{2,40}$'),
  provider_ref text not null check (char_length(provider_ref) between 1 and 200),
  adult boolean,
  verified_gender text check (verified_gender in ('female', 'male', 'other')),
  id_last4 text check (id_last4 ~ '^[0-9A-Z]{4}$'),
  verified_at timestamptz,
  expires_at timestamptz,
  updated_at timestamptz not null default now(),
  primary key (user_id, kind),
  constraint verified_has_time check (status <> 'verified' or verified_at is not null),
  -- A verified government ID always says whether the person is an adult and their verified gender.
  constraint government_id_facts check (kind <> 'government_id' or status <> 'verified'
                                        or (adult is true and verified_gender is not null)),
  constraint selfie_has_no_identity check (kind <> 'selfie' or (adult is null and verified_gender is null and id_last4 is null))
);
revoke all on private.user_verifications from public, anon, authenticated;

create table private.user_verification_events (
  id bigint generated always as identity primary key,
  event_key text not null unique check (char_length(event_key) between 8 and 200),
  user_id uuid not null,
  kind text not null,
  status text not null,
  provider text not null,
  provider_ref text not null,
  source text not null check (source in ('webhook', 'admin')),
  actor uuid,
  note text check (note is null or char_length(note) <= 300),
  created_at timestamptz not null default now()
);
create trigger append_only before update or delete on private.user_verification_events
  for each row execute function private.accounting_append_only();
revoke all on private.user_verification_events from public, anon, authenticated;

-- First approval date, once per person (the female first-month exemption counts from it and never restarts).
alter table public.companion_profiles add column first_approved_at timestamptz;
update public.companion_profiles set first_approved_at = coalesce(reviewed_at, updated_at) where status = 'approved';

-- ---------- Facts ----------
create function private.verification_enforced()
returns boolean language sql stable security definer set search_path = ''
as $$ select coalesce((select s.enforced from public.verification_settings s where s.id = 1), false); $$;
revoke execute on function private.verification_enforced() from public, anon, authenticated;

create function private.is_verified(p_user uuid, p_kind text)
returns boolean language sql stable security definer set search_path = ''
as $$
  select case p_kind
    when 'phone' then exists (select 1 from auth.users u where u.id = p_user and u.phone_confirmed_at is not null)
    when 'email' then exists (select 1 from auth.users u where u.id = p_user and u.email_confirmed_at is not null)
    else exists (select 1 from private.user_verifications v
                 where v.user_id = p_user and v.kind = p_kind and v.status = 'verified'
                   and (v.expires_at is null or v.expires_at > now())
                   and (p_kind <> 'government_id' or v.adult is true))
  end;
$$;
revoke execute on function private.is_verified(uuid, text) from public, anon, authenticated;

-- The checks a person still needs: members need phone, email and selfie; companions also a government ID (18+).
create function private.missing_verifications(p_user uuid, p_companion boolean)
returns text[] language sql stable security definer set search_path = ''
as $$
  select coalesce(array_agg(k order by o), '{}')
  from unnest(case when p_companion then array['phone', 'email', 'selfie', 'government_id']
                   else array['phone', 'email', 'selfie'] end) with ordinality as x(k, o)
  where not private.is_verified(p_user, k);
$$;
revoke execute on function private.missing_verifications(uuid, boolean) from public, anon, authenticated;

create function private.require_verified(p_user uuid, p_companion boolean, p_action text)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare
  missing text[];
begin
  if not private.verification_enforced() then return; end if;
  missing := private.missing_verifications(p_user, p_companion);
  if cardinality(missing) > 0 then
    raise exception 'Verify your % before %.', array_to_string(missing, ', '), p_action
      using errcode = 'P0001', detail = 'verification:' || array_to_string(missing, ',');
  end if;
end;
$$;
revoke execute on function private.require_verified(uuid, boolean, text) from public, anon, authenticated;

-- Premium rule. True when the rule is off, when the companion has an active Premium entitlement, or during the
-- female first-month exemption (KYC-verified gender only).
create function private.companion_premium_ok(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$
  select not s.premium_rule_enabled
         or private.has_active_subscription(p_user)
         or exists (
           select 1 from private.user_verifications v join public.companion_profiles c on c.user_id = v.user_id
           where v.user_id = p_user and v.kind = 'government_id' and v.status = 'verified' and v.adult is true
             and v.verified_gender = 'female' and c.first_approved_at is not null
             and c.first_approved_at > now() - make_interval(days => s.female_grace_days))
  from public.verification_settings s where s.id = 1;
$$;
revoke execute on function private.companion_premium_ok(uuid) from public, anon, authenticated;

-- Why a companion cannot take bookings right now (empty when they can).
create function private.companion_blockers(p_user uuid)
returns text[] language sql stable security definer set search_path = ''
as $$
  select array_remove(array[
    case when not exists (select 1 from public.companion_profiles c where c.user_id = p_user and c.status = 'approved')
         then 'not_approved' end,
    case when private.verification_enforced() and cardinality(private.missing_verifications(p_user, true)) > 0
         then 'verification' end,
    case when not private.companion_premium_ok(p_user) then 'premium' end
  ], null);
$$;
revoke execute on function private.companion_blockers(uuid) from public, anon, authenticated;

create function private.companion_bookable(p_user uuid)
returns boolean language sql stable security definer set search_path = ''
as $$ select cardinality(private.companion_blockers(p_user)) = 0; $$;
revoke execute on function private.companion_bookable(uuid) from public, anon, authenticated;

create function private.require_companion_bookable(p_user uuid)
returns void language plpgsql stable security definer set search_path = ''
as $$
declare
  b text[] := private.companion_blockers(p_user);
begin
  if cardinality(b) > 0 then
    raise exception '%', case b[1]
        when 'not_approved' then 'This companion is not available for bookings.'
        when 'verification' then 'This companion has not finished identity and age verification.'
        else 'This companion needs an active Premium membership to take bookings.' end
      using errcode = 'P0001', detail = 'companion:' || array_to_string(b, ',');
  end if;
end;
$$;
revoke execute on function private.require_companion_bookable(uuid) from public, anon, authenticated;

-- ---------- Enforcement ----------
create function private.enforce_member_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'likes' then
    perform private.require_verified(new.liker_id, false, 'liking profiles');
  elsif tg_table_name = 'messages' then
    perform private.require_verified(new.sender_id, false, 'sending messages');
  end if;
  return new;
end;
$$;
revoke execute on function private.enforce_member_verification() from public, anon, authenticated;
create trigger b_require_verification before insert on public.likes
  for each row execute function private.enforce_member_verification();
create trigger b_require_verification before insert on public.messages
  for each row execute function private.enforce_member_verification();

create function private.enforce_booking_eligibility()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.require_verified(new.member_id, false, 'requesting a booking');
    perform private.require_companion_bookable(new.companion_id);
  elsif new.status = 'accepted' and old.status is distinct from 'accepted' then
    perform private.require_companion_bookable(new.companion_id);
  end if;
  return new;
end;
$$;
revoke execute on function private.enforce_booking_eligibility() from public, anon, authenticated;
create trigger b_booking_eligibility before insert or update of status on public.bookings
  for each row execute function private.enforce_booking_eligibility();

create function private.enforce_companion_verification()
returns trigger language plpgsql security definer set search_path = ''
as $$
begin
  if tg_table_name = 'companion_profiles' then
    if new.status = 'approved' and old.status is distinct from 'approved' then
      perform private.require_verified(new.user_id, true, 'this companion can be approved');
      new.first_approved_at := coalesce(old.first_approved_at, now());
    end if;
    -- first_approved_at is set once by the database and never edited.
    if new.first_approved_at is distinct from old.first_approved_at and old.first_approved_at is not null then
      new.first_approved_at := old.first_approved_at;
    end if;
  elsif tg_table_name = 'companion_services' then
    if new.active and (tg_op = 'INSERT' or not old.active) then
      perform private.require_verified(new.companion_id, true, 'publishing a listing');
    end if;
  elsif tg_table_name = 'companion_availability' then
    perform private.require_verified(new.companion_id, true, 'setting availability');
  end if;
  return new;
end;
$$;
revoke execute on function private.enforce_companion_verification() from public, anon, authenticated;
create trigger b_companion_verification before update of status, first_approved_at on public.companion_profiles
  for each row execute function private.enforce_companion_verification();
create trigger b_companion_verification before insert or update of active on public.companion_services
  for each row execute function private.enforce_companion_verification();
create trigger b_companion_verification before insert on public.companion_availability
  for each row execute function private.enforce_companion_verification();

-- ---------- Reading ----------
-- Booleans only: no provider references, ID digits or gender leave the database.
create function public.my_verification_status()
returns table (phone boolean, email boolean, selfie boolean, government_id boolean, enforced boolean,
               member_ready boolean, companion_ready boolean)
language sql stable security definer set search_path = ''
as $$
  select private.is_verified(u, 'phone'), private.is_verified(u, 'email'), private.is_verified(u, 'selfie'),
         private.is_verified(u, 'government_id'), private.verification_enforced(),
         cardinality(private.missing_verifications(u, false)) = 0,
         cardinality(private.missing_verifications(u, true)) = 0
  from (select (select auth.uid()) as u) x where x.u is not null;
$$;
revoke execute on function public.my_verification_status() from public, anon;
grant execute on function public.my_verification_status() to authenticated;

create function public.my_companion_eligibility()
returns table (approved boolean, verification_ok boolean, premium_rule_enabled boolean, premium_ok boolean,
               exemption_ends_at timestamptz, bookable boolean, blockers text[])
language sql stable security definer set search_path = ''
as $$
  select exists (select 1 from public.companion_profiles c where c.user_id = x.u and c.status = 'approved'),
         cardinality(private.missing_verifications(x.u, true)) = 0,
         s.premium_rule_enabled,
         private.companion_premium_ok(x.u),
         (select c.first_approved_at + make_interval(days => s.female_grace_days)
          from public.companion_profiles c join private.user_verifications v on v.user_id = c.user_id
          where c.user_id = x.u and v.kind = 'government_id' and v.status = 'verified' and v.verified_gender = 'female'
            and c.first_approved_at is not null),
         private.companion_bookable(x.u),
         private.companion_blockers(x.u)
  from (select (select auth.uid()) as u) x, public.verification_settings s
  where x.u is not null and s.id = 1;
$$;
revoke execute on function public.my_companion_eligibility() from public, anon;
grant execute on function public.my_companion_eligibility() to authenticated;

-- Which of these companions can take bookings now (for "unavailable" labels; no reasons are shown to others).
create function public.companions_bookable(p_ids uuid[])
returns table (user_id uuid, bookable boolean)
language sql stable security definer set search_path = ''
as $$
  select c.user_id, private.companion_bookable(c.user_id)
  from public.companion_profiles c
  where c.user_id = any (coalesce(p_ids, '{}')) and c.status = 'approved' and cardinality(p_ids) <= 200;
$$;
revoke execute on function public.companions_bookable(uuid[]) from public, anon;
grant execute on function public.companions_bookable(uuid[]) to authenticated;

-- ---------- Writing results ----------
create function private.record_verification(p_event text, p_user uuid, p_kind text, p_status text, p_provider text,
                                            p_ref text, p_adult boolean, p_gender text, p_last4 text,
                                            p_expires timestamptz, p_source text, p_actor uuid, p_note text)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  st text := p_status;
begin
  if p_kind not in ('selfie', 'government_id') then
    raise exception 'Unknown verification kind.' using errcode = '22023';
  end if;
  if p_status not in ('pending', 'verified', 'failed', 'expired', 'revoked') then
    raise exception 'Unknown verification status.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user) then
    raise exception 'Unknown user.' using errcode = 'P0001';
  end if;
  -- A government ID that does not prove the person is an adult is never "verified".
  if p_kind = 'government_id' and st = 'verified' and (p_adult is not true or p_gender is null) then
    st := 'failed';
  end if;
  insert into private.user_verification_events (event_key, user_id, kind, status, provider, provider_ref, source, actor, note)
  values (p_event, p_user, p_kind, st, p_provider, p_ref, p_source, p_actor, left(p_note, 300))
  on conflict (event_key) do nothing;
  if not found then return 'duplicate'; end if;
  insert into private.user_verifications as v (user_id, kind, status, provider, provider_ref, adult, verified_gender,
                                               id_last4, verified_at, expires_at, updated_at)
  values (p_user, p_kind, st, p_provider, p_ref,
          case when p_kind = 'government_id' then p_adult end,
          case when p_kind = 'government_id' then p_gender end,
          case when p_kind = 'government_id' then upper(right(p_last4, 4)) end,
          case when st = 'verified' then now() end, p_expires, now())
  on conflict (user_id, kind) do update
    set status = excluded.status, provider = excluded.provider, provider_ref = excluded.provider_ref,
        adult = coalesce(excluded.adult, v.adult), verified_gender = coalesce(excluded.verified_gender, v.verified_gender),
        id_last4 = coalesce(excluded.id_last4, v.id_last4),
        verified_at = case when excluded.status = 'verified' then now() else v.verified_at end,
        expires_at = excluded.expires_at, updated_at = now();
  perform private.notify(p_user, 'verification_updated',
    case st when 'verified' then 'Verification complete' when 'pending' then 'Verification in progress'
            else 'Verification needs attention' end,
    case p_kind when 'selfie' then 'Selfie check' else 'Identity and age check' end, null);
  return st;
end;
$$;
revoke execute on function private.record_verification(text, uuid, text, text, text, text, boolean, text, text,
                                                       timestamptz, text, uuid, text) from public, anon, authenticated;

alter table public.notifications drop constraint notifications_kind_check;
-- The list from 20261201100000_booking_meeting_place plus the kinds this release adds.
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review',
  'booking_no_show', 'booking_place',
  'verification_updated', 'gift_received', 'withdrawal_updated', 'payment_updated'));

-- Vendor webhooks, called by the API after it verified the vendor's signature. The secret is the guard (the API
-- uses the publishable key, as for booking jobs and Play Billing).
create function public.verification_record_result(p_secret text, p_event text, p_user uuid, p_kind text,
                                                  p_status text, p_provider text, p_ref text,
                                                  p_adult boolean default null, p_gender text default null,
                                                  p_last4 text default null, p_expires timestamptz default null)
returns text language plpgsql security definer set search_path = ''
as $$
begin
  if not private.integration_secret_ok('verification', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return private.record_verification(p_event, p_user, p_kind, p_status, p_provider, p_ref, p_adult, p_gender, p_last4,
                                     p_expires, 'webhook', null, null);
end;
$$;
revoke execute on function public.verification_record_result(text, text, uuid, text, text, text, text, boolean, text,
                                                             text, timestamptz) from public;
grant execute on function public.verification_record_result(text, text, uuid, text, text, text, text, boolean, text,
                                                           text, timestamptz) to anon, authenticated;

-- A human review of documents (F-05: until a vendor is contracted). Audited, admin only, reason required.
create function public.admin_record_verification(p_user uuid, p_kind text, p_status text, p_note text,
                                                 p_adult boolean default null, p_gender text default null,
                                                 p_last4 text default null)
returns text language plpgsql security definer set search_path = ''
as $$
declare
  st text;
begin
  perform private.require_role('admin');
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record what was checked (at least 5 characters).' using errcode = '22023';
  end if;
  st := private.record_verification('admin:' || gen_random_uuid(), p_user, p_kind, p_status, 'manual_review',
                                    'admin:' || (select auth.uid()), p_adult, p_gender, p_last4, null, 'admin',
                                    (select auth.uid()), p_note);
  perform private.log_action('verification_' || st, 'user', p_user::text, p_note, jsonb_build_object('kind', p_kind));
  return st;
end;
$$;
revoke execute on function public.admin_record_verification(uuid, text, text, text, boolean, text, text) from public, anon;
grant execute on function public.admin_record_verification(uuid, text, text, text, boolean, text, text) to authenticated;

create function public.admin_user_verification(p_user uuid)
returns table (kind text, status text, provider text, adult boolean, verified_gender text, id_last4 text,
               verified_at timestamptz, expires_at timestamptz, phone boolean, email boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select k.kind, v.status, v.provider, v.adult, v.verified_gender, v.id_last4, v.verified_at, v.expires_at,
         private.is_verified(p_user, 'phone'), private.is_verified(p_user, 'email')
  from (values ('selfie'), ('government_id')) k(kind)
  left join private.user_verifications v on v.user_id = p_user and v.kind = k.kind;
end;
$$;
revoke execute on function public.admin_user_verification(uuid) from public, anon;
grant execute on function public.admin_user_verification(uuid) to authenticated;

create function public.admin_verification_settings()
returns table (enforced boolean, premium_rule_enabled boolean, premium_rule_approval text, female_grace_days int,
               updated_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query select s.enforced, s.premium_rule_enabled, s.premium_rule_approval, s.female_grace_days, s.updated_at
               from public.verification_settings s where s.id = 1;
end;
$$;
revoke execute on function public.admin_verification_settings() from public, anon;
grant execute on function public.admin_verification_settings() to authenticated;

-- Switching enforcement or the Premium rule is a super-admin decision and is audited.
create function public.admin_set_verification_enforced(p_enabled boolean, p_reason text)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('super_admin');
  if char_length(coalesce(btrim(p_reason), '')) < 5 then
    raise exception 'Record why (at least 5 characters).' using errcode = '22023';
  end if;
  update public.verification_settings set enforced = p_enabled, updated_by = (select auth.uid()), updated_at = now()
  where id = 1;
  perform private.log_action(case when p_enabled then 'verification_enforced_on' else 'verification_enforced_off' end,
    'settings', 'verification', p_reason);
end;
$$;
revoke execute on function public.admin_set_verification_enforced(boolean, text) from public, anon;
grant execute on function public.admin_set_verification_enforced(boolean, text) to authenticated;

create function public.admin_set_premium_rule(p_enabled boolean, p_approval text, p_grace_days int default null)
returns void language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('super_admin');
  if p_enabled and char_length(coalesce(btrim(p_approval), '')) < 5 then
    raise exception 'Record the written legal approval reference before switching the Premium rule on (F-12).'
      using errcode = '22023';
  end if;
  update public.verification_settings
     set premium_rule_enabled = p_enabled,
         premium_rule_approval = case when p_enabled then btrim(p_approval) else premium_rule_approval end,
         female_grace_days = coalesce(p_grace_days, female_grace_days),
         updated_by = (select auth.uid()), updated_at = now()
   where id = 1;
  perform private.log_action(case when p_enabled then 'premium_rule_on' else 'premium_rule_off' end,
    'settings', 'premium_rule', coalesce(p_approval, 'switched off'),
    jsonb_build_object('grace_days', p_grace_days));
end;
$$;
revoke execute on function public.admin_set_premium_rule(boolean, text, int) from public, anon;
grant execute on function public.admin_set_premium_rule(boolean, text, int) to authenticated;
