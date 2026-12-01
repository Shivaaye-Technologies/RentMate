-- RentMate-staging (wgoscvlghavqepaojeao): migrations NOT yet applied, in apply order. FOR REVIEW ONLY.
-- Staging's latest applied migration: 20261123140000_age_attestation_enforcement (checked 2026-11-28 via list_migrations).
-- Do not run this file as a whole. Apply each migration separately, in this order, only after approval.
--
-- 1. 20261123150000_payment_account_registry.sql — Admin-managed payment account registry for RentMate token purchases.
-- 2. 20261123160000_financial_config_versions.sql — Versioned token pricing and jurisdiction-specific tax configuration.
-- 3. 20261123170000_retry_rejected_livekit_joins.sql — Retry rejected LiveKit joins when the provider redelivers the same webhook event.
-- 4. 20261124160000_token_subscription_entitlements.sql — RentMate entitlement and discovery allowance foundation.
-- 5. 20261124173000_rewind_allowance.sql — Server-side rolling rewind allowance. Rewind is the deletion of a member's own pass.
-- 6. 20261126090000_booking_token_holds.sql — Token-funded bookings (founder decision F-10/F-11/F-24, 2026-11-26): sandbox implementation only.
-- 7. 20261126100000_play_billing_purchases.sql — Google Play purchase recording (docs/PLAY_BILLING_IMPLEMENTATION.md). Sandbox only. Append-only.
-- 8. 20261126110000_admin_role_tiers.sql — Staff role tiers: super_admin > master_admin > sub_admin > agent > member (no role). Append-only.
-- 9. 20261126120000_booking_expiry_job.sql — System-wide expiry of unanswered booking requests (refunds their token holds). Append-only.
-- 10. 20261126130000_revoke_anon_social_reads.sql — Defence in depth: signed-out (anon) sessions get no table privilege on private social data. RLS already return
-- 11. 20261126140000_booking_checkin_and_settlement.sql — Meetup check-in codes and automatic settlement of finished token bookings (sandbox). Append-only.
-- 12. 20261126150000_live_room_for_restricted.sql — Restrict live room details to the people the API's live flows serve (finding SEC-2). Append-only.
-- 13. 20261126160000_booking_settlement_reversal.sql — Admin decision on disputes raised after a booking settled (finding SEC-1). Sandbox tokens only. Append-only.
-- 14. 20261126170000_reconciliation_keeps_release_rules.sql — Follow-up to 20261126160000. Append-only.
-- 15. 20261127100000_explicit_api_role_grants.sql — Explicit least-privilege grants for authenticated mobile clients.
-- 16. 20261128090000_contact_info_guard.sql — No off-platform contact details anywhere members write text (founder rule: no number sharing, no WhatsApp or
-- 17. 20261128100000_booking_otp_release.sql — OTP release and automatic no-show refunds for token bookings (founder rule, sandbox). Append-only.
-- 18. 20261128110000_no_show_respects_meetup_evidence.sql — No-show refunds respect meetup evidence (sandbox token bookings). Append-only. Fixes 20261128100000, where the
-- 19. 20261128120000_contact_guard_v2.sql — Contact-detail guard, version 2. Append-only; replaces the rules of 20261128090000 (same triggers, same tables

-- ======================================================================
-- FILE: supabase/migrations/20261123150000_payment_account_registry.sql
-- sha256: f76966576281d28fe13090f05309d46ec32acf5ea6796d0b171d9c0474fb3179
-- ======================================================================
-- Admin-managed payment account registry for RentMate token purchases.
-- Stores merchant configuration metadata only. Provider secrets are never stored here.
-- No payment capture, QR issuance, or token credit is enabled by this migration.

create table public.payment_provider_accounts (
  id uuid primary key default gen_random_uuid(),
  payment_method text not null check (payment_method in ('card', 'upi')),
  provider_key text not null check (provider_key in ('razorpay', 'cashfree', 'payu', 'upi_psp')),
  display_name text not null check (char_length(btrim(display_name)) between 2 and 80),
  merchant_reference text not null check (char_length(btrim(merchant_reference)) between 2 and 120),
  environment text not null default 'test' check (environment in ('test', 'live')),
  currency text not null default 'INR' check (currency = 'INR'),
  priority integer not null default 100 check (priority between 1 and 10000),
  min_amount_paise bigint not null default 100 check (min_amount_paise > 0),
  max_amount_paise bigint not null default 10000000 check (max_amount_paise >= min_amount_paise),
  upi_vpa text,
  dynamic_qr_supported boolean not null default false,
  status text not null default 'draft'
    check (status in ('draft', 'test_pending', 'active', 'paused', 'disabled')),
  secret_reference text,
  last_tested_at timestamptz,
  last_test_status text check (last_test_status in ('passed', 'failed')),
  created_by uuid not null references auth.users(id),
  updated_by uuid not null references auth.users(id),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint payment_account_method_config check (
    (
      payment_method = 'upi'
      and upi_vpa is not null
      and position('@' in upi_vpa) > 1
      and position('@' in substring(upi_vpa from position('@' in upi_vpa) + 1)) = 0
      and char_length(split_part(upi_vpa, '@', 1)) between 2 and 255
      and char_length(split_part(upi_vpa, '@', 2)) between 2 and 64
      and translate(split_part(upi_vpa, '@', 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-', '') = ''
      and translate(split_part(upi_vpa, '@', 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-', '') = ''
    )
    or (payment_method = 'card' and upi_vpa is null)
  )
);

create index payment_provider_accounts_routing_idx
  on public.payment_provider_accounts(payment_method, environment, status, priority);

alter table public.payment_provider_accounts enable row level security;
-- The table is intentionally inaccessible to browser roles. Admin reads go through
-- admin_list_payment_accounts(), which masks secret_reference as a boolean.
revoke all on public.payment_provider_accounts from public, anon, authenticated;

create function public.admin_list_payment_accounts()
returns table (
  id uuid,
  payment_method text,
  provider_key text,
  display_name text,
  merchant_reference text,
  environment text,
  currency text,
  priority integer,
  min_amount_paise bigint,
  max_amount_paise bigint,
  upi_vpa text,
  dynamic_qr_supported boolean,
  status text,
  last_tested_at timestamptz,
  last_test_status text,
  secret_configured boolean
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');

  return query
    select
      a.id,
      a.payment_method,
      a.provider_key,
      a.display_name,
      a.merchant_reference,
      a.environment,
      a.currency,
      a.priority,
      a.min_amount_paise,
      a.max_amount_paise,
      a.upi_vpa,
      a.dynamic_qr_supported,
      a.status,
      a.last_tested_at,
      a.last_test_status,
      (a.secret_reference is not null)
    from public.payment_provider_accounts a
    order by a.payment_method, a.priority, a.created_at;
end;
$$;

create function public.admin_upsert_payment_account(
  p_id uuid,
  p_payment_method text,
  p_provider_key text,
  p_display_name text,
  p_merchant_reference text,
  p_environment text,
  p_priority integer,
  p_min_amount_paise bigint,
  p_max_amount_paise bigint,
  p_upi_vpa text,
  p_dynamic_qr_supported boolean
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  result_id uuid;
begin
  perform private.require_role('admin');

  if p_payment_method not in ('card', 'upi')
    or p_provider_key not in ('razorpay', 'cashfree', 'payu', 'upi_psp')
    or p_environment not in ('test', 'live')
    or p_priority not between 1 and 10000
    or p_min_amount_paise <= 0
    or p_max_amount_paise < p_min_amount_paise
    or char_length(btrim(coalesce(p_display_name, ''))) not between 2 and 80
    or char_length(btrim(coalesce(p_merchant_reference, ''))) not between 2 and 120
    or (
      p_payment_method = 'upi'
      and (
        position('@' in coalesce(p_upi_vpa, '')) <= 1
        or position('@' in substring(coalesce(p_upi_vpa, '') from position('@' in coalesce(p_upi_vpa, '')) + 1)) > 0
        or char_length(split_part(coalesce(p_upi_vpa, ''), '@', 1)) not between 2 and 255
        or char_length(split_part(coalesce(p_upi_vpa, ''), '@', 2)) not between 2 and 64
        or translate(split_part(coalesce(p_upi_vpa, ''), '@', 1), 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789._-', '') <> ''
        or translate(split_part(coalesce(p_upi_vpa, ''), '@', 2), 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789.-', '') <> ''
      )
    )
    or (p_payment_method = 'card' and p_upi_vpa is not null)
    or (p_payment_method = 'card' and p_provider_key = 'upi_psp')
    or (p_payment_method = 'upi' and p_provider_key not in ('razorpay', 'cashfree', 'upi_psp'))
  then
    raise exception 'Invalid payment account configuration.' using errcode = '22023';
  end if;

  if p_id is null then
    insert into public.payment_provider_accounts (
      payment_method,
      provider_key,
      display_name,
      merchant_reference,
      environment,
      priority,
      min_amount_paise,
      max_amount_paise,
      upi_vpa,
      dynamic_qr_supported,
      created_by,
      updated_by
    )
    values (
      p_payment_method,
      p_provider_key,
      btrim(p_display_name),
      btrim(p_merchant_reference),
      p_environment,
      p_priority,
      p_min_amount_paise,
      p_max_amount_paise,
      nullif(btrim(p_upi_vpa), ''),
      coalesce(p_dynamic_qr_supported, false),
      me,
      me
    )
    returning id into result_id;
  else
    update public.payment_provider_accounts
    set
      payment_method = p_payment_method,
      provider_key = p_provider_key,
      display_name = btrim(p_display_name),
      merchant_reference = btrim(p_merchant_reference),
      environment = p_environment,
      priority = p_priority,
      min_amount_paise = p_min_amount_paise,
      max_amount_paise = p_max_amount_paise,
      upi_vpa = nullif(btrim(p_upi_vpa), ''),
      dynamic_qr_supported = coalesce(p_dynamic_qr_supported, false),
      status = 'draft',
      secret_reference = null,
      last_tested_at = null,
      last_test_status = null,
      updated_by = me,
      updated_at = now()
    where id = p_id
    returning id into result_id;

    if result_id is null then
      raise exception 'Payment account not found.' using errcode = 'P0002';
    end if;
  end if;

  perform private.log_action(
    'payment_account_saved',
    'payment_provider_account',
    result_id::text,
    'Payment account metadata changed; account requires connection testing before activation.',
    jsonb_build_object(
      'method', p_payment_method,
      'provider', p_provider_key,
      'environment', p_environment
    )
  );

  return result_id;
end;
$$;

create function public.admin_set_payment_account_status(p_id uuid, p_status text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');

  if p_status is null
    or p_status not in ('paused', 'disabled', 'test_pending')
  then
    raise exception
      'Only pause, disable, or test-pending transitions are available until provider credentials are securely connected and tested.'
      using errcode = '22023';
  end if;

  update public.payment_provider_accounts
  set
    status = p_status,
    updated_by = (select auth.uid()),
    updated_at = now()
  where id = p_id;

  if not found then
    raise exception 'Payment account not found.' using errcode = 'P0002';
  end if;

  perform private.log_action(
    'payment_account_status_changed',
    'payment_provider_account',
    p_id::text,
    p_status,
    jsonb_build_object('status', p_status)
  );
end;
$$;

revoke execute on function public.admin_list_payment_accounts() from public, anon;
revoke execute on function public.admin_upsert_payment_account(uuid, text, text, text, text, text, integer, bigint, bigint, text, boolean) from public, anon;
revoke execute on function public.admin_set_payment_account_status(uuid, text) from public, anon;

grant execute on function public.admin_list_payment_accounts() to authenticated;
grant execute on function public.admin_upsert_payment_account(uuid, text, text, text, text, text, integer, bigint, bigint, text, boolean) to authenticated;
grant execute on function public.admin_set_payment_account_status(uuid, text) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261123160000_financial_config_versions.sql
-- sha256: 8d8d8259dbf1c27f29322a15c10072a765b42d270db179b1419f173edfae6c10
-- ======================================================================
-- Versioned token pricing and jurisdiction-specific tax configuration.
-- Changes require a proposer and a different administrator to approve.
-- This migration does not enable token purchases, deposits, withdrawals or payouts.

create table public.financial_config_versions (
  id uuid primary key default gen_random_uuid(),
  config_type text not null check (config_type in ('token_pricing', 'tax_rule')),
  payload jsonb not null check (jsonb_typeof(payload) = 'object'),
  effective_at timestamptz not null,
  reason text not null check (char_length(btrim(reason)) between 5 and 1000),
  created_by uuid not null references auth.users(id),
  created_at timestamptz not null default now()
);

create index financial_config_versions_effective_idx
  on public.financial_config_versions(config_type, effective_at desc, created_at desc);

create table public.financial_config_approvals (
  id bigint generated always as identity primary key,
  config_id uuid not null references public.financial_config_versions(id),
  approver_id uuid not null references auth.users(id),
  decision text not null check (decision in ('approved', 'rejected')),
  note text check (note is null or char_length(note) <= 1000),
  created_at timestamptz not null default now(),
  unique (config_id, approver_id),
  unique (config_id)
);

alter table public.financial_config_versions enable row level security;
alter table public.financial_config_approvals enable row level security;
revoke all on public.financial_config_versions, public.financial_config_approvals
  from public, anon, authenticated;

create function private.financial_config_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Financial configuration history is immutable; create a new version.'
    using errcode = '42501';
end;
$$;

revoke execute on function private.financial_config_immutable() from public;

create trigger financial_config_versions_immutable
  before update or delete on public.financial_config_versions
  for each row execute function private.financial_config_immutable();

create trigger financial_config_approvals_immutable
  before update or delete on public.financial_config_approvals
  for each row execute function private.financial_config_immutable();

create function public.admin_propose_financial_config(
  p_config_type text,
  p_payload jsonb,
  p_effective_at timestamptz,
  p_reason text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  result_id uuid;
  item jsonb;
  package_code text;
  token_count numeric;
  price_paise numeric;
  bonus_count numeric;
  tax_rate numeric;
  reviewed_date date;
begin
  perform private.require_role('admin');

  if p_config_type is null
    or p_config_type not in ('token_pricing', 'tax_rule')
    or p_payload is null
    or jsonb_typeof(p_payload) <> 'object'
    or p_effective_at is null
    or p_effective_at < now()
    or char_length(btrim(coalesce(p_reason, ''))) not between 5 and 1000
  then
    raise exception 'Invalid financial configuration proposal.' using errcode = '22023';
  end if;

  if p_config_type = 'token_pricing' then
    if exists (
      select 1
      from jsonb_object_keys(p_payload) as k(key)
      where key not in ('currency', 'tax_inclusive', 'packages')
    ) then
      raise exception 'Unknown token pricing configuration property.'
        using errcode = '22023';
    end if;
    if coalesce(p_payload->>'currency', '') !~ '^[A-Z]+$'
      or char_length(p_payload->>'currency') <> 3
      or jsonb_typeof(p_payload->'packages') is distinct from 'array'
      or jsonb_typeof(p_payload->'tax_inclusive') is distinct from 'boolean'
    then
      raise exception 'Token pricing requires a three-letter currency, packages and tax_inclusive.'
        using errcode = '22023';
    end if;

    if jsonb_array_length(p_payload->'packages') = 0 then
      raise exception 'Token pricing requires at least one package.' using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_array_elements(p_payload->'packages') as package(item)
      group by lower(btrim(package.item->>'code'))
      having count(*) > 1
    ) then
      raise exception 'Token package codes must be unique within a pricing version.'
        using errcode = '22023';
    end if;

    for item in select value from jsonb_array_elements(p_payload->'packages')
    loop
      if jsonb_typeof(item) <> 'object'
        or jsonb_typeof(item->'code') is distinct from 'string'
        or jsonb_typeof(item->'tokens') is distinct from 'number'
        or jsonb_typeof(item->'price_paise') is distinct from 'number'
        or (item ? 'bonus_tokens' and jsonb_typeof(item->'bonus_tokens') is distinct from 'number')
      then
        raise exception 'Each package requires code, tokens, price_paise and optional bonus_tokens.'
          using errcode = '22023';
      end if;

      if exists (
        select 1
        from jsonb_object_keys(item) as k(key)
        where key not in ('code', 'tokens', 'price_paise', 'bonus_tokens')
      ) then
        raise exception 'Unknown token package property.'
          using errcode = '22023';
      end if;

      package_code := item->>'code';
      token_count := (item->>'tokens')::numeric;
      price_paise := (item->>'price_paise')::numeric;
      bonus_count := coalesce(item->>'bonus_tokens', '0')::numeric;

      if char_length(package_code) not between 2 and 40
        or package_code !~ '^[A-Za-z0-9_-]+$'
        or token_count <= 0 or token_count > 999999999
        or token_count <> trunc(token_count)
        or price_paise <= 0 or price_paise > 999999999999
        or price_paise <> trunc(price_paise)
        or bonus_count < 0 or bonus_count > 999999999
        or bonus_count <> trunc(bonus_count)
      then
        raise exception 'Package code, token quantity, price or bonus quantity is invalid.'
          using errcode = '22023';
      end if;
    end loop;
  else
    if exists (
      select 1
      from jsonb_object_keys(p_payload) as k(key)
      where key not in (
        'country_code', 'state_code', 'tax_category',
        'tax_name', 'rate_bps', 'treatment', 'tax_review'
      )
    ) then
      raise exception 'Unknown tax configuration property.'
        using errcode = '22023';
    end if;

    if jsonb_typeof(p_payload->'country_code') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_category') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_name') is distinct from 'string'
      or jsonb_typeof(p_payload->'rate_bps') is distinct from 'number'
      or jsonb_typeof(p_payload->'treatment') is distinct from 'string'
    then
      raise exception 'Tax rules require jurisdiction, category, name, explicit rate and treatment.'
        using errcode = '22023';
    end if;

    if char_length(p_payload->>'country_code') <> 2
      or p_payload->>'country_code' !~ '^[A-Z]+$'
      or char_length(btrim(p_payload->>'tax_category')) = 0
      or char_length(btrim(p_payload->>'tax_name')) = 0
      or p_payload->>'treatment' not in ('inclusive', 'exclusive')
    then
      raise exception 'Invalid tax jurisdiction or treatment.' using errcode = '22023';
    end if;

    tax_rate := (p_payload->>'rate_bps')::numeric;
    if tax_rate < 0 or tax_rate > 100000 or tax_rate <> trunc(tax_rate) then
      raise exception 'Tax rate must be a non-negative integer in basis points.'
        using errcode = '22023';
    end if;

    if jsonb_typeof(p_payload->'tax_review') is distinct from 'object' then
      raise exception 'Tax rules require documented professional review evidence.'
        using errcode = '22023';
    end if;

    if exists (
      select 1
      from jsonb_object_keys(p_payload->'tax_review') as k(key)
      where key not in (
        'reviewer_name', 'qualification', 'organization', 'reviewed_on',
        'jurisdiction', 'supply_scope', 'customer_scope', 'evidence_reference'
      )
    ) then
      raise exception 'Unknown tax review evidence property.'
        using errcode = '22023';
    end if;

    if jsonb_typeof(p_payload->'tax_review'->'reviewer_name') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'qualification') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'organization') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'reviewed_on') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'jurisdiction') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'supply_scope') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'customer_scope') is distinct from 'string'
      or jsonb_typeof(p_payload->'tax_review'->'evidence_reference') is distinct from 'string'
      or char_length(btrim(p_payload->'tax_review'->>'reviewer_name')) < 2
      or char_length(btrim(p_payload->'tax_review'->>'qualification')) < 3
      or char_length(btrim(p_payload->'tax_review'->>'organization')) < 2
      or char_length(btrim(p_payload->'tax_review'->>'jurisdiction')) < 2
      or char_length(btrim(p_payload->'tax_review'->>'supply_scope')) < 10
      or char_length(btrim(p_payload->'tax_review'->>'customer_scope')) < 10
      or char_length(btrim(p_payload->'tax_review'->>'evidence_reference')) < 3
    then
      raise exception 'Tax review evidence fields are incomplete.'
        using errcode = '22023';
    end if;

    if p_payload->'tax_review'->>'reviewed_on' !~ '^[0-9]{4}-[0-9]{2}-[0-9]{2}$' then
      raise exception 'Tax review date must use YYYY-MM-DD.'
        using errcode = '22023';
    end if;

    begin
      reviewed_date := (p_payload->'tax_review'->>'reviewed_on')::date;
    exception when others then
      raise exception 'Tax review date is invalid.'
        using errcode = '22023';
    end;

    if reviewed_date > current_date then
      raise exception 'Tax review date cannot be in the future.'
        using errcode = '22023';
    end if;


    if p_payload ? 'state_code'
      and (jsonb_typeof(p_payload->'state_code') is distinct from 'string'
        or char_length(p_payload->>'state_code') > 16)
    then
      raise exception 'Invalid state or province code.' using errcode = '22023';
    end if;
  end if;

  insert into public.financial_config_versions(
    config_type, payload, effective_at, reason, created_by
  )
  values (p_config_type, p_payload, p_effective_at, btrim(p_reason), me)
  returning id into result_id;

  perform private.log_action(
    'financial_config_proposed',
    'financial_config_version',
    result_id::text,
    'Financial configuration proposed; awaiting approval from a different administrator.',
    jsonb_build_object('config_type', p_config_type, 'effective_at', p_effective_at)
  );

  return result_id;
end;
$$;

create function public.admin_approve_financial_config(
  p_config_id uuid,
  p_decision text default 'approved',
  p_note text default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  proposer uuid;
  config_kind text;
  config_effective_at timestamptz;
begin
  perform private.require_role('admin');

  if p_decision is null
    or p_decision not in ('approved', 'rejected')
    or (p_note is not null and char_length(p_note) > 1000)
  then
    raise exception 'Invalid approval decision.' using errcode = '22023';
  end if;

  select created_by, config_type, effective_at
    into proposer, config_kind, config_effective_at
  from public.financial_config_versions
  where id = p_config_id
  for update;

  if proposer is null then
    raise exception 'Financial configuration not found.' using errcode = 'P0002';
  end if;

  if config_kind = 'tax_rule'
    and char_length(btrim(coalesce(p_note, ''))) < 20 then
    raise exception 'Tax decisions require a meaningful review note of at least 20 characters.'
      using errcode = '22023';
  end if;

  if p_decision = 'approved' and config_effective_at <= now() then
    raise exception
      'This proposal has reached or passed its effective date. Create a new proposal.'
      using errcode = '22023';
  end if;

  if proposer = (select auth.uid()) then
    raise exception 'A different administrator must approve this change.' using errcode = '42501';
  end if;

  if exists (
    select 1 from public.financial_config_approvals where config_id = p_config_id
  ) then
    raise exception 'This configuration already has a decision.' using errcode = '23505';
  end if;

  insert into public.financial_config_approvals(config_id, approver_id, decision, note)
  values (p_config_id, (select auth.uid()), p_decision, nullif(btrim(p_note), ''));

  perform private.log_action(
    'financial_config_' || p_decision,
    'financial_config_version',
    p_config_id::text,
    coalesce(nullif(btrim(p_note), ''), 'Financial configuration decision recorded.'),
    jsonb_build_object('config_type', config_kind, 'decision', p_decision)
  );
end;
$$;

create function public.admin_list_financial_configs()
returns table (
  id uuid,
  config_type text,
  payload jsonb,
  effective_at timestamptz,
  reason text,
  created_by uuid,
  created_at timestamptz,
  approval_count bigint,
  approver_id uuid,
  decision text,
  status text
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');

  return query
    select
      c.id,
      c.config_type,
      c.payload,
      c.effective_at,
      c.reason,
      c.created_by,
      c.created_at,
      count(a.id),
      max(a.approver_id::text)::uuid,
      max(a.decision),
      case
        when max(a.decision) = 'rejected' then 'rejected'
        when count(a.id) = 0 then 'awaiting_approval'
        when c.effective_at > now() then 'scheduled'
        else 'active'
      end
    from public.financial_config_versions c
    left join public.financial_config_approvals a on a.config_id = c.id
    group by c.id
    order by c.created_at desc;
end;
$$;

-- Immutable snapshots for future purchase/refund/earning integrations.
-- Browser roles cannot insert or alter snapshots; purchase flows remain disabled.
create table public.financial_transaction_snapshots (
  id bigint generated always as identity primary key,
  user_id uuid references auth.users(id) on delete set null,
  source_type text not null
    check (source_type in ('token_purchase', 'refund', 'earning', 'adjustment')),
  source_reference text not null
    check (char_length(source_reference) between 1 and 160),
  pricing_config_id uuid references public.financial_config_versions(id),
  tax_config_id uuid references public.financial_config_versions(id),
  currency text not null check (currency ~ '^[A-Z]+$' and char_length(currency) = 3),
  token_quantity bigint check (token_quantity is null or token_quantity >= 0),
  subtotal_paise bigint not null check (subtotal_paise >= 0),
  tax_paise bigint not null check (tax_paise >= 0),
  total_paise bigint not null check (total_paise >= 0),
  pricing_snapshot jsonb not null,
  tax_snapshot jsonb not null,
  idempotency_key text not null unique
    check (char_length(idempotency_key) between 8 and 160),
  created_at timestamptz not null default now()
);

alter table public.financial_transaction_snapshots enable row level security;
revoke all on public.financial_transaction_snapshots from public, anon, authenticated;

create function private.financial_snapshot_immutable()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Financial transaction snapshots are immutable.' using errcode = '42501';
end;
$$;

revoke execute on function private.financial_snapshot_immutable() from public;

create trigger financial_transaction_snapshots_immutable
  before update or delete on public.financial_transaction_snapshots
  for each row execute function private.financial_snapshot_immutable();

revoke execute on function public.admin_propose_financial_config(text, jsonb, timestamptz, text)
  from public, anon;
revoke execute on function public.admin_approve_financial_config(uuid, text, text)
  from public, anon;
revoke execute on function public.admin_list_financial_configs()
  from public, anon;

grant execute on function public.admin_propose_financial_config(text, jsonb, timestamptz, text)
  to authenticated;
grant execute on function public.admin_approve_financial_config(uuid, text, text)
  to authenticated;
grant execute on function public.admin_list_financial_configs()
  to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261123170000_retry_rejected_livekit_joins.sql
-- sha256: 5914f4c909d3b8bedfaeb783c9a394b7e1ad4629b240062e5ed301b7652722a5
-- ======================================================================
-- Retry rejected LiveKit joins when the provider redelivers the same webhook event.
-- The API must return 5xx if RemoveParticipant fails; on retry, this function re-checks room
-- authorization even though the event id is already recorded, so the kick is attempted again.
create or replace function public.live_webhook_ingest(p_secret text, p_event jsonb)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  ev text := p_event ->> 'event';
  ev_id text := p_event ->> 'id';
  room text := p_event #>> '{room,name}';
  ident text := p_event #>> '{participant,identity}';
  uid uuid;
  at timestamptz := coalesce(to_timestamp(nullif(p_event ->> 'createdAt', '')::bigint), now());
  settled_call_id uuid;
begin
  if not private.integration_secret_ok('livekit_webhook', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if ev_id is null or ev is null then raise exception 'Invalid event.' using errcode = '22023'; end if;
  if ident ~* '^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$' then
    uid := ident::uuid;
  end if;

  insert into private.webhook_events (id, event, room_name, identity, occurred_at)
  values (ev_id, ev, room, ident, at) on conflict (id) do nothing;
  if not found then
    -- A prior removal attempt may have failed. Re-evaluate a duplicate join instead of
    -- returning kick=false, otherwise provider retries could never complete the removal.
    if ev = 'participant_joined' and (uid is null or not private.room_allowed(room, uid)) then
      return jsonb_build_object('duplicate', true, 'kick', true);
    end if;
    return jsonb_build_object('duplicate', true, 'kick', false);
  end if;

  if ev = 'participant_joined' then
    if uid is null or not private.room_allowed(room, uid) then
      return jsonb_build_object('duplicate', false, 'kick', true);
    end if;
    insert into private.room_presence (room_name, identity, joined_at) values (room, uid, at);
  elsif ev = 'participant_left' and uid is not null then
    update private.room_presence set left_at = greatest(at, joined_at)
    where id = (select id from private.room_presence where room_name = room and identity = uid and left_at is null
                order by joined_at desc limit 1);
  elsif ev = 'room_finished' then
    update private.room_presence set left_at = greatest(at, joined_at) where room_name = room and left_at is null;
    select id into settled_call_id from public.call_sessions where room_name = room;
    if settled_call_id is not null then perform private.call_settle(settled_call_id, at); end if;
  end if;
  return jsonb_build_object('duplicate', false, 'kick', false);
end;
$$;

-- ======================================================================
-- FILE: supabase/migrations/20261124160000_token_subscription_entitlements.sql
-- sha256: fb9a2e63480e37abd75ee3f8e6a01a01ff2b70307ba99ac04ec21c32da7ff9fc
-- ======================================================================
-- RentMate entitlement and discovery allowance foundation.
-- No purchase, billing, cash redemption, creator payout, or booking settlement is enabled here.
-- Token SKUs are intentionally disabled until store/provider and legal gates are approved.

alter table public.metering_rates
  add column free_dislikes_per_24h integer not null default 15
    check (free_dislikes_per_24h between 0 and 10000),
  add column free_rewinds_per_24h integer not null default 3
    check (free_rewinds_per_24h between 0 and 10000);

-- Founder-approved rates. These are configuration only: call_metering_enabled and
-- allowances_enforced remain false until their complete server workflows ship.
update public.metering_rates
set voice_tokens_per_minute = 60,
    video_tokens_per_second = 5,
    free_likes_per_24h = 15,
    free_dislikes_per_24h = 15,
    free_rewinds_per_24h = 3,
    free_messages_per_24h = 10000,
    allowances_enforced = false,
    call_metering_enabled = false,
    updated_at = now()
where id = 1;

create table public.subscription_entitlements (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  plan_key text not null check (plan_key in ('monthly')),
  status text not null check (status in ('pending', 'active', 'grace', 'expired', 'revoked')),
  provider text not null check (provider in ('google_play', 'apple', 'admin')),
  provider_purchase_id text,
  current_period_start timestamptz not null,
  current_period_end timestamptz not null,
  verified_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (current_period_end > current_period_start),
  check (status not in ('active', 'grace') or verified_at is not null),
  unique (provider, provider_purchase_id)
);
create index subscription_entitlements_user_period
  on public.subscription_entitlements(user_id, current_period_end desc);
alter table public.subscription_entitlements enable row level security;
revoke all on public.subscription_entitlements from anon, authenticated;
grant select on public.subscription_entitlements to authenticated;
grant all on public.subscription_entitlements to service_role;
create policy "members read own subscription entitlement"
  on public.subscription_entitlements for select to authenticated
  using (user_id = (select auth.uid()));

-- Catalog rows are planning SKUs only. The 500-token ceiling is enforced by a DB constraint;
-- enabled stays false until a separately reviewed billing release.
create table public.token_package_catalog (
  sku text primary key check (sku ~ '^[a-z0-9][a-z0-9_-]{2,63}$'),
  token_quantity integer not null check (token_quantity between 1 and 500),
  price_inr_paise integer not null check (price_inr_paise > 0),
  enabled boolean not null default false,
  effective_from timestamptz not null default now(),
  created_at timestamptz not null default now()
);
alter table public.token_package_catalog enable row level security;
revoke all on public.token_package_catalog from anon, authenticated;
grant select on public.token_package_catalog to authenticated;
create policy "authenticated can read disabled token package catalog"
  on public.token_package_catalog for select to authenticated using (true);

insert into public.token_package_catalog (sku, token_quantity, price_inr_paise)
values
  ('planning_50', 50, 100000),
  ('planning_100', 100, 180000),
  ('planning_250', 250, 425000),
  ('planning_500', 500, 750000);

-- Discovery actions are recorded server-side by table triggers, so direct client INSERTs
-- cannot bypass free-tier quotas. Subscriber status never bypasses safety/abuse controls.
create table public.discovery_action_usage (
  id bigint generated always as identity primary key,
  user_id uuid not null references public.profiles(id) on delete cascade,
  action text not null check (action in ('like', 'dislike')),
  created_at timestamptz not null default now()
);
create index discovery_action_usage_user_action_time
  on public.discovery_action_usage(user_id, action, created_at desc);
alter table public.discovery_action_usage enable row level security;
revoke all on public.discovery_action_usage from anon, authenticated;
grant select on public.discovery_action_usage to authenticated;
create policy "members read own discovery usage"
  on public.discovery_action_usage for select to authenticated
  using (user_id = (select auth.uid()));

create function private.has_active_subscription(p_user uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.subscription_entitlements s
    where s.user_id = p_user
      and s.status in ('active', 'grace')
      and s.verified_at is not null
      and s.current_period_start <= now()
      and s.current_period_end > now()
  );
$$;
revoke execute on function private.has_active_subscription(uuid) from public, anon, authenticated;

create function private.enforce_discovery_action()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid;
  v_action text;
  v_limit integer;
  v_used bigint;
  v_subscriber boolean;
begin
  if tg_table_name = 'likes' then
    v_user := new.liker_id;
    v_action := 'like';
  elsif tg_table_name = 'passes' then
    v_user := new.passer_id;
    v_action := 'dislike';
  else
    raise exception 'Unsupported discovery action table.' using errcode = '22023';
  end if;

  -- Nested writes from trusted server-side triggers (for example, demo like-back)
  -- are system-generated actions, not a second client action to meter.
  if pg_catalog.pg_trigger_depth() > 1 then
    return new;
  end if;

  -- SQL migrations, trusted service-role jobs and the isolated test harness may have no JWT.
  -- Enforce identity and quotas whenever this is a member-authenticated request.
  if (select auth.uid()) is not null then
    if v_user is null or v_user <> (select auth.uid()) then
      raise exception 'Discovery action must belong to the signed-in member.' using errcode = '42501';
    end if;
  else
    return new;
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 0));
  select private.has_active_subscription(v_user) into v_subscriber;

  if v_action = 'like' then
    select free_likes_per_24h into v_limit from public.metering_rates where id = 1;
  else
    select free_dislikes_per_24h into v_limit from public.metering_rates where id = 1;
  end if;

  select count(*) into v_used
  from public.discovery_action_usage u
  where u.user_id = v_user
    and u.action = v_action
    and u.created_at > now() - interval '24 hours';

  if not coalesce(v_subscriber, false) and v_used >= coalesce(v_limit, 0) then
    raise exception 'Daily % limit reached. Subscribe for unlimited discovery actions.', v_action
      using errcode = 'P0001';
  end if;

  if not coalesce(v_subscriber, false) then
    insert into public.discovery_action_usage(user_id, action)
    values (v_user, v_action);
  end if;
  return new;
end;
$$;
revoke execute on function private.enforce_discovery_action() from public, anon, authenticated;

create trigger enforce_like_allowance
  before insert on public.likes
  for each row execute function private.enforce_discovery_action();
create trigger enforce_dislike_allowance
  before insert on public.passes
  for each row execute function private.enforce_discovery_action();

-- Client-readable, caller-scoped entitlement snapshot. No client can create or extend a subscription.
create function public.my_subscription_entitlement()
returns table (
  is_subscriber boolean,
  plan_key text,
  status text,
  current_period_end timestamptz
)
language sql
stable
security invoker
set search_path = ''
as $$
  select
    coalesce(s.status in ('active', 'grace') and s.verified_at is not null
      and s.current_period_start <= now() and s.current_period_end > now(), false),
    s.plan_key,
    s.status,
    s.current_period_end
  from (select (select auth.uid()) as user_id) me
  left join lateral (
    select e.plan_key, e.status, e.verified_at, e.current_period_start, e.current_period_end
    from public.subscription_entitlements e
    where e.user_id = me.user_id
    order by e.current_period_end desc
    limit 1
  ) s on true
  where me.user_id is not null;
$$;
revoke execute on function public.my_subscription_entitlement() from public, anon;
grant execute on function public.my_subscription_entitlement() to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261124173000_rewind_allowance.sql
-- sha256: 61adb83b18170650efe91b5c92d30a9cd32698178489775d7616abb822dae950
-- ======================================================================
-- Server-side rolling rewind allowance. Rewind is the deletion of a member's own pass.
-- The usage row is append-only, so deleting/recreating a pass cannot reset the allowance.
-- Subscriber exemption is entitlement-based; no billing or purchase flow is enabled.

alter table public.discovery_action_usage
  drop constraint discovery_action_usage_action_check,
  add constraint discovery_action_usage_action_check
    check (action in ('like', 'dislike', 'rewind'));

create function private.enforce_rewind_allowance()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user uuid := old.passer_id;
  v_limit integer;
  v_used bigint;
  v_subscriber boolean;
begin
  -- Trusted migrations/jobs and isolated fixtures without a member JWT do not
  -- consume a member allowance. Authenticated requests must act as the owner.
  if (select auth.uid()) is null then
    return old;
  end if;

  if v_user is null or v_user <> (select auth.uid()) then
    raise exception 'A member can only rewind their own pass.'
      using errcode = '42501';
  end if;

  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtextextended(v_user::text, 0));
  select private.has_active_subscription(v_user) into v_subscriber;

  select free_rewinds_per_24h
    into v_limit
    from public.metering_rates
   where id = 1;

  select count(*)
    into v_used
    from public.discovery_action_usage u
   where u.user_id = v_user
     and u.action = 'rewind'
     and u.created_at > now() - interval '24 hours';

  if not coalesce(v_subscriber, false) and v_used >= coalesce(v_limit, 0) then
    raise exception 'Daily rewind limit reached. Subscribe for unlimited rewinds.'
      using errcode = 'P0001';
  end if;

  if not coalesce(v_subscriber, false) then
    insert into public.discovery_action_usage(user_id, action)
    values (v_user, 'rewind');
  end if;

  return old;
end;
$$;

revoke execute on function private.enforce_rewind_allowance() from public, anon, authenticated;

create trigger enforce_rewind_allowance
  before delete on public.passes
  for each row execute function private.enforce_rewind_allowance();

-- ======================================================================
-- FILE: supabase/migrations/20261126090000_booking_token_holds.sql
-- sha256: 48db041c0d6a16b7c54cfdfcba401607a02dfecd4ed092ca46fe7ae3fd8694a6
-- ======================================================================
-- Token-funded bookings (founder decision F-10/F-11/F-24, 2026-11-26): sandbox implementation only.
-- docs/BOOKING_TOKEN_ACCOUNTING.md describes the model; docs/INDIA_LAUNCH_AND_BOOKING_SAFETY.md is the specification.
--
-- Append-only. Separate, server-authoritative records for each domain:
--   * member wallet           public.token_ledger (existing): hold debits and refund credits are new reasons;
--   * booking token holds     public.booking_token_holds (one per booking) + public.booking_token_hold_events;
--   * quote snapshots         public.booking_token_quotes (immutable: price, minutes, commission, shares, policy);
--   * creator pending earning public.creator_booking_earnings (tokens; never withdrawable, transferable or cashable);
--   * platform commission     public.platform_commission_entries;
--   * booking chat            public.booking_messages (exactly the two booking participants).
--
-- Fail closed. Token spend on bookings needs public.booking_token_settings.sandbox_spend_enabled = true AND both
-- participants marked as testers (profiles.is_tester, set only by an admin). live_spend_enabled is locked false by a
-- constraint: enabling real spend needs a reviewed migration after the legal, tax, provider and store approvals.
-- Nothing here buys tokens, converts tokens to INR, pays creators or moves money.

-- ===== Settings and gates =====
create table public.booking_token_settings (
  id smallint primary key default 1 check (id = 1),
  sandbox_spend_enabled boolean not null default false,
  live_spend_enabled boolean not null default false,
  policy_version text not null default 'sandbox-2026-11-26' check (char_length(policy_version) between 3 and 40),
  chat_retention_days int not null default 30 check (chat_retention_days between 1 and 365),
  max_sandbox_grant int not null default 5000 check (max_sandbox_grant between 0 and 100000),
  updated_by uuid,
  updated_at timestamptz not null default now(),
  -- Real booking spend stays off until written approvals exist and a migration removes this check.
  constraint live_spend_off check (not live_spend_enabled)
);
insert into public.booking_token_settings (id) values (1);
alter table public.booking_token_settings enable row level security;
revoke all on public.booking_token_settings from anon, authenticated;
grant select on public.booking_token_settings to authenticated;
create policy "booking token settings readable" on public.booking_token_settings for select to authenticated
  using (true);

-- Token price on a service (tokens per hour, or per session). Null = this service cannot be booked with tokens.
alter table public.companion_services
  add column price_tokens integer check (price_tokens is null or price_tokens between 1 and 100000);
grant insert (price_tokens) on public.companion_services to authenticated;
grant update (price_tokens) on public.companion_services to authenticated;

-- Stale unanswered requests expire instead of staying open forever.
alter table public.bookings drop constraint bookings_status_check;
alter table public.bookings add constraint bookings_status_check check (status in (
  'requested', 'pending', 'accepted', 'rejected', 'cancelled', 'completed', 'disputed', 'expired'));

-- Wallet ledger reasons for holds, refunds and clearly marked sandbox credits (superset of the old list).
alter table public.token_ledger drop constraint token_ledger_reason_check;
alter table public.token_ledger add constraint token_ledger_reason_check check (reason in (
  'registration_bonus', 'like', 'message', 'voice_call', 'video_call', 'admin_adjustment', 'refund',
  'booking_hold', 'booking_refund', 'sandbox_grant'));

-- ===== Records =====
create table public.booking_token_quotes (
  id bigint generated always as identity primary key,
  booking_id uuid not null unique references public.bookings (id) on delete restrict,
  service_id uuid,
  pricing text not null check (pricing in ('hourly', 'session')),
  price_tokens integer not null check (price_tokens > 0),
  minutes int not null check (minutes > 0),
  gross_tokens bigint not null check (gross_tokens > 0),
  commission_pct numeric(5, 2) not null check (commission_pct between 0 and 50),
  commission_tokens bigint not null check (commission_tokens >= 0),
  creator_tokens bigint not null check (creator_tokens >= 0),
  policy_version text not null,
  created_at timestamptz not null default now(),
  constraint shares_add_up check (commission_tokens + creator_tokens = gross_tokens)
);

create table public.booking_token_holds (
  booking_id uuid primary key references public.bookings (id) on delete restrict,
  member_id uuid not null,  -- no foreign key: the record outlives a deleted account (accounting)
  companion_id uuid not null,
  tokens bigint not null check (tokens > 0),
  status text not null default 'held' check (status in ('held', 'frozen', 'released', 'settled')),
  freeze_reason text check (char_length(freeze_reason) <= 300),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index booking_token_holds_member on public.booking_token_holds (member_id);
create index booking_token_holds_companion on public.booking_token_holds (companion_id);

create table public.booking_token_hold_events (
  id bigint generated always as identity primary key,
  booking_id uuid not null references public.booking_token_holds (booking_id) on delete restrict,
  event text not null check (event in ('held', 'frozen', 'unfrozen', 'released', 'settled')),
  tokens bigint not null check (tokens >= 0),
  ledger_entry bigint,
  note text check (char_length(note) <= 300),
  actor uuid,
  created_at timestamptz not null default now()
);
create index booking_token_hold_events_booking on public.booking_token_hold_events (booking_id);

create table public.creator_booking_earnings (
  id bigint generated always as identity primary key,
  booking_id uuid not null unique references public.bookings (id) on delete restrict,
  creator_id uuid not null,  -- no foreign key, kept for accounting
  tokens bigint not null check (tokens >= 0),
  quote_id bigint not null references public.booking_token_quotes (id),
  -- Pending only. There is no withdrawal, transfer, redemption or payout path (F-10).
  status text not null default 'pending' check (status in ('pending')),
  created_at timestamptz not null default now()
);
create index creator_booking_earnings_creator on public.creator_booking_earnings (creator_id);

create table public.platform_commission_entries (
  id bigint generated always as identity primary key,
  booking_id uuid not null unique references public.bookings (id) on delete restrict,
  gross_tokens bigint not null check (gross_tokens > 0),
  commission_pct numeric(5, 2) not null,
  commission_tokens bigint not null check (commission_tokens >= 0),
  quote_id bigint not null references public.booking_token_quotes (id),
  created_at timestamptz not null default now()
);

create table public.booking_completion_confirmations (
  booking_id uuid not null references public.bookings (id) on delete cascade,
  user_id uuid not null,
  confirmed_at timestamptz not null default now(),
  primary key (booking_id, user_id)
);

-- Quotes, hold events, earnings and commission never change once written (corrections are new entries).
create function private.accounting_append_only()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception 'Booking accounting records are append-only.' using errcode = '42501';
end;
$$;
revoke execute on function private.accounting_append_only() from public;
create trigger append_only before update or delete on public.booking_token_quotes
  for each row execute function private.accounting_append_only();
create trigger append_only before update or delete on public.booking_token_hold_events
  for each row execute function private.accounting_append_only();
create trigger append_only before update or delete on public.creator_booking_earnings
  for each row execute function private.accounting_append_only();
create trigger append_only before update or delete on public.platform_commission_entries
  for each row execute function private.accounting_append_only();
create trigger append_only before delete on public.booking_token_holds
  for each row execute function private.accounting_append_only();

-- Read access: participants see their own booking's quote, hold and events; creators see their own earnings;
-- commission entries are admin-only (no policy). No client can write any of these tables.
alter table public.booking_token_quotes enable row level security;
alter table public.booking_token_holds enable row level security;
alter table public.booking_token_hold_events enable row level security;
alter table public.creator_booking_earnings enable row level security;
alter table public.platform_commission_entries enable row level security;
alter table public.booking_completion_confirmations enable row level security;
revoke all on public.booking_token_quotes, public.booking_token_holds, public.booking_token_hold_events,
  public.creator_booking_earnings, public.platform_commission_entries, public.booking_completion_confirmations
  from anon, authenticated;
grant select on public.booking_token_quotes, public.booking_token_holds, public.booking_token_hold_events,
  public.creator_booking_earnings, public.booking_completion_confirmations to authenticated;

create function private.booking_participant(p_booking uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.bookings b where b.id = p_booking
                 and (select auth.uid()) in (b.member_id, b.companion_id));
$$;
revoke execute on function private.booking_participant(uuid) from public;
grant execute on function private.booking_participant(uuid) to authenticated;

create policy "quotes read participants" on public.booking_token_quotes for select to authenticated
  using (private.booking_participant(booking_id));
create policy "holds read participants" on public.booking_token_holds for select to authenticated
  using ((select auth.uid()) in (member_id, companion_id));
create policy "hold events read participants" on public.booking_token_hold_events for select to authenticated
  using (private.booking_participant(booking_id));
create policy "earnings read own" on public.creator_booking_earnings for select to authenticated
  using (creator_id = (select auth.uid()));
create policy "confirmations read participants" on public.booking_completion_confirmations for select
  to authenticated using (private.booking_participant(booking_id));

-- ===== Core operations =====
create function private.booking_tokens_allowed(p_member uuid, p_companion uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce((select s.sandbox_spend_enabled from public.booking_token_settings s where s.id = 1), false)
     and exists (select 1 from public.profiles p where p.id = p_member and p.is_tester and not p.is_demo)
     and exists (select 1 from public.profiles p where p.id = p_companion and p.is_tester and not p.is_demo);
$$;
revoke execute on function private.booking_tokens_allowed(uuid, uuid) from public;

create function private.token_quote(p_pricing text, p_price_tokens integer, p_minutes int, p_commission_pct numeric)
returns table (gross_tokens bigint, commission_tokens bigint, creator_tokens bigint)
language sql
immutable
set search_path = ''
as $$
  with g as (
    select case when p_pricing = 'session' then p_price_tokens::bigint
                else ceil(p_price_tokens * p_minutes / 60.0)::bigint end as gross
  )
  select g.gross, floor(g.gross * p_commission_pct / 100)::bigint,
         g.gross - floor(g.gross * p_commission_pct / 100)::bigint
  from g;
$$;
revoke execute on function private.token_quote(text, integer, int, numeric) from public;

-- Server-side quote preview (nothing is reserved). Amounts always come from the stored service.
create function public.booking_token_quote(p_service uuid, p_minutes int)
returns table (gross_tokens bigint, available_balance bigint, enough_tokens boolean, token_booking_available boolean,
               policy_version text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  s public.companion_services;
  q record;
  bal bigint;
begin
  select * into s from public.companion_services where id = p_service and active;
  if s.id is null or not private.companion_visible(s.companion_id) then
    raise exception 'This service is not available.' using errcode = 'P0001';
  end if;
  if s.price_tokens is null then
    raise exception 'This service has no token price.' using errcode = 'P0001';
  end if;
  if p_minutes is null or p_minutes < s.min_minutes or p_minutes > s.max_minutes then
    raise exception 'Choose between % and % minutes for this service.', s.min_minutes, s.max_minutes
      using errcode = 'P0001';
  end if;
  select * into q from private.token_quote(s.pricing, s.price_tokens, p_minutes,
                                           (select commission_pct from public.platform_settings));
  bal := coalesce((select w.balance from public.token_wallets w where w.user_id = me), 0);
  return query select q.gross_tokens, bal, bal >= q.gross_tokens, private.booking_tokens_allowed(me, s.companion_id),
                      (select st.policy_version from public.booking_token_settings st where st.id = 1);
end;
$$;

-- Request a booking and reserve its tokens in one transaction. Retrying with the same idempotency key returns the
-- same booking and never reserves twice. If anything fails (availability, balance, gates), nothing is kept.
create function public.booking_request_with_tokens(
  p_service uuid, p_starts_at timestamptz, p_minutes int, p_meeting_point text, p_note text,
  p_idempotency_key text
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := private.require_member();
  s public.companion_services;
  bk public.bookings;
  b uuid;
  q record;
  pct numeric(5, 2);
  quote_id bigint;
  entry bigint;
begin
  if p_idempotency_key is null or char_length(p_idempotency_key) not between 8 and 80 then
    raise exception 'A request key is required.' using errcode = '22023';
  end if;
  select * into s from public.companion_services where id = p_service and active;
  if s.id is null then raise exception 'This service is not available.' using errcode = 'P0001'; end if;
  if s.price_tokens is null then
    raise exception 'This service cannot be booked with tokens.' using errcode = 'P0001';
  end if;
  if not private.booking_tokens_allowed(me, s.companion_id) then
    raise exception 'Booking with tokens is not available yet.' using errcode = 'P0001';
  end if;
  -- Serialises this member's token bookings so concurrent requests cannot both pass the balance check.
  perform pg_advisory_xact_lock(hashtextextended('booking_tokens:' || me::text, 0));

  b := public.booking_request(p_service, p_starts_at, p_minutes, p_meeting_point, coalesce(p_note, ''),
                              p_idempotency_key);
  if exists (select 1 from public.booking_token_holds h where h.booking_id = b) then
    return b; -- replay of a request that already holds its tokens
  end if;
  select * into bk from public.bookings where id = b for update;
  if bk.status not in ('requested', 'pending') or bk.service_id is distinct from p_service then
    raise exception 'This request key belongs to another booking.' using errcode = 'P0001';
  end if;

  pct := (select commission_pct from public.platform_settings);
  select * into q from private.token_quote(s.pricing, s.price_tokens, bk.duration_minutes, pct);
  insert into public.booking_token_quotes (booking_id, service_id, pricing, price_tokens, minutes, gross_tokens,
    commission_pct, commission_tokens, creator_tokens, policy_version)
  values (b, s.id, s.pricing, s.price_tokens, bk.duration_minutes, q.gross_tokens, pct, q.commission_tokens,
    q.creator_tokens, (select policy_version from public.booking_token_settings where id = 1))
  returning id into quote_id;
  -- ledger_post refuses a negative balance; the raised error rolls back the booking too.
  entry := private.ledger_post(me, -q.gross_tokens, 'booking_hold', 'booking', b::text, 'booking_hold:' || b);
  insert into public.booking_token_holds (booking_id, member_id, companion_id, tokens)
  values (b, me, s.companion_id, q.gross_tokens);
  insert into public.booking_token_hold_events (booking_id, event, tokens, ledger_entry, actor)
  values (b, 'held', q.gross_tokens, entry, me);
  return b;
end;
$$;

-- Returns held (or frozen) tokens to the member with a compensating ledger entry. Idempotent.
create function private.booking_hold_release(p_booking uuid, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  h public.booking_token_holds;
  entry bigint;
begin
  select * into h from public.booking_token_holds where booking_id = p_booking for update;
  if h.booking_id is null or h.status not in ('held', 'frozen') then return; end if;
  if exists (select 1 from public.profiles p where p.id = h.member_id) then
    entry := private.ledger_post(h.member_id, h.tokens, 'booking_refund', 'booking', p_booking::text,
                                 'booking_refund:' || p_booking);
  end if;
  update public.booking_token_holds set status = 'released', updated_at = now() where booking_id = p_booking;
  insert into public.booking_token_hold_events (booking_id, event, tokens, ledger_entry, note, actor)
  values (p_booking, 'released', h.tokens, entry, left(p_note, 300), (select auth.uid()));
end;
$$;
revoke execute on function private.booking_hold_release(uuid, text) from public, anon, authenticated;

-- Consumes the hold into the creator's pending earnings and the platform commission, from the quote snapshot.
-- Only callable from completion paths; a frozen hold settles only when p_reviewed (moderator decision).
create function private.booking_hold_settle(p_booking uuid, p_reviewed boolean, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  h public.booking_token_holds;
  q public.booking_token_quotes;
begin
  select * into h from public.booking_token_holds where booking_id = p_booking for update;
  if h.booking_id is null or h.status in ('released', 'settled') then return; end if;
  if h.status = 'frozen' and not p_reviewed then
    raise exception 'This booking is under review; it cannot be completed yet.' using errcode = 'P0001';
  end if;
  select * into q from public.booking_token_quotes where booking_id = p_booking;
  insert into public.creator_booking_earnings (booking_id, creator_id, tokens, quote_id)
  values (p_booking, h.companion_id, q.creator_tokens, q.id);
  insert into public.platform_commission_entries (booking_id, gross_tokens, commission_pct, commission_tokens, quote_id)
  values (p_booking, q.gross_tokens, q.commission_pct, q.commission_tokens, q.id);
  update public.booking_token_holds set status = 'settled', updated_at = now() where booking_id = p_booking;
  insert into public.booking_token_hold_events (booking_id, event, tokens, note, actor)
  values (p_booking, 'settled', h.tokens, left(p_note, 300), (select auth.uid()));
end;
$$;
revoke execute on function private.booking_hold_settle(uuid, boolean, text) from public, anon, authenticated;

create function private.booking_hold_freeze(p_booking uuid, p_reason text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  update public.booking_token_holds set status = 'frozen', freeze_reason = left(p_reason, 300), updated_at = now()
  where booking_id = p_booking and status = 'held';
  if found then
    insert into public.booking_token_hold_events (booking_id, event, tokens, note, actor)
    select p_booking, 'frozen', h.tokens, left(p_reason, 300), (select auth.uid())
    from public.booking_token_holds h where h.booking_id = p_booking;
  end if;
end;
$$;
revoke execute on function private.booking_hold_freeze(uuid, text) from public, anon, authenticated;

-- ===== Booking chat (participant-only) =====
create table public.booking_messages (
  id uuid primary key default gen_random_uuid(),
  booking_id uuid not null references public.bookings (id) on delete cascade,
  sender_id uuid,  -- null for system events
  kind text not null default 'text' check (kind in ('text', 'system')),
  body text not null check (char_length(btrim(body)) between 1 and 1000),
  created_at timestamptz not null default now(),
  constraint system_has_no_sender check ((kind = 'system') = (sender_id is null))
);
create index booking_messages_booking_time on public.booking_messages (booking_id, created_at);
alter table public.booking_messages enable row level security;
revoke all on public.booking_messages from anon, authenticated;
grant select on public.booking_messages to authenticated;
grant insert (booking_id, body) on public.booking_messages to authenticated;

-- Open from the request until chat_retention_days after the booking ends (support and disputes).
create function private.booking_chat_open(p_booking uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1 from public.bookings b
    where b.id = p_booking and (select auth.uid()) in (b.member_id, b.companion_id)
      and now() < b.ends_at + make_interval(days => (select s.chat_retention_days from public.booking_token_settings s
                                                       where s.id = 1)));
$$;
revoke execute on function private.booking_chat_open(uuid) from public;
grant execute on function private.booking_chat_open(uuid) to authenticated;

-- Whether the two participants of the caller's own booking have blocked each other (false for other bookings, so
-- it reveals nothing about people outside the caller's bookings).
create function private.booking_pair_blocked(p_booking uuid)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (select 1 from public.bookings b where b.id = p_booking
                 and (select auth.uid()) in (b.member_id, b.companion_id)
                 and private.blocked_pair(b.member_id, b.companion_id));
$$;
revoke execute on function private.booking_pair_blocked(uuid) from public;
grant execute on function private.booking_pair_blocked(uuid) to authenticated;

create policy "booking chat read participants" on public.booking_messages for select to authenticated
  using (private.booking_chat_open(booking_id));
create policy "booking chat write participants" on public.booking_messages for insert to authenticated
  with check (
    sender_id = (select auth.uid()) and kind = 'text'
    and private.booking_chat_open(booking_id)
    and not private.is_suspended((select auth.uid()))
    and not private.booking_pair_blocked(booking_id)
  );

create function private.screen_booking_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Members can only write booking_id and body (column grants), so a client row always arrives as kind 'text'.
  -- System events are written by private.booking_system_message with kind 'system' and no sender.
  if new.kind = 'text' then
    new.sender_id := (select auth.uid());
    new.created_at := now();
    if private.prohibited_text(new.body) is not null then
      raise exception 'RentMate does not allow sexual or adult content, escorting or sexual solicitation. Please rephrase.'
        using errcode = '23514';
    end if;
    if (select count(*) from public.booking_messages m where m.sender_id = new.sender_id
        and m.created_at > now() - interval '1 minute') >= 20 then
      raise exception 'You are sending messages too fast. Please wait a moment.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.screen_booking_message() from public;
create trigger screen_booking_message before insert on public.booking_messages
  for each row execute function private.screen_booking_message();
alter publication supabase_realtime add table public.booking_messages;

create function private.booking_system_message(p_booking uuid, p_body text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.booking_messages (booking_id, sender_id, kind, body) values (p_booking, null, 'system', p_body);
$$;
revoke execute on function private.booking_system_message(uuid, text) from public, anon, authenticated;

-- ===== Lifecycle: holds and chat follow booking status =====
create function private.booking_token_lifecycle()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    perform private.booking_system_message(new.id, 'Booking requested: ' || new.service_title || '.');
    return new;
  end if;
  if new.status is not distinct from old.status then return new; end if;
  if new.status in ('rejected', 'cancelled', 'expired') then
    perform private.booking_hold_release(new.id, 'Booking ' || new.status);
  elsif new.status = 'disputed' then
    perform private.booking_hold_freeze(new.id, 'Dispute opened');
  elsif new.status = 'completed' then
    -- A completion that follows a dispute is a moderator decision (admin_resolve_dispute).
    perform private.booking_hold_settle(new.id, old.status = 'disputed', 'Booking completed');
  end if;
  perform private.booking_system_message(new.id, 'Booking ' || new.status || '.');
  return new;
end;
$$;
revoke execute on function private.booking_token_lifecycle() from public;
create trigger booking_token_lifecycle after insert or update of status on public.bookings
  for each row execute function private.booking_token_lifecycle();

-- A safety report about a booking freezes its tokens until a moderator decides.
create function private.freeze_on_booking_report()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Only a participant's report freezes the tokens (others could otherwise freeze any booking by id).
  if new.booking_id is not null and exists (
       select 1 from public.bookings b where b.id = new.booking_id and new.reporter_id in (b.member_id, b.companion_id)) then
    perform private.booking_hold_freeze(new.booking_id, 'Report: ' || new.reason);
  end if;
  return new;
end;
$$;
revoke execute on function private.freeze_on_booking_report() from public;
create trigger freeze_booking_tokens_on_report after insert on public.reports
  for each row execute function private.freeze_on_booking_report();

-- Completion: bookings with a token hold need both participants to confirm; others keep the old behaviour.
create or replace function public.booking_complete(p_booking uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or (bk.member_id is distinct from me and bk.companion_id is distinct from me) then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.status <> 'accepted' or bk.ends_at > now() then
    raise exception 'Only accepted bookings that have ended can be completed.' using errcode = 'P0001';
  end if;
  if exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking) then
    if exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking and h.status = 'frozen') then
      raise exception 'This booking is under review; it cannot be completed yet.' using errcode = 'P0001';
    end if;
    insert into public.booking_completion_confirmations (booking_id, user_id) values (p_booking, me)
    on conflict do nothing;
    if (select count(*) from public.booking_completion_confirmations c
        where c.booking_id = p_booking and c.user_id in (bk.member_id, bk.companion_id)) < 2 then
      perform private.booking_system_message(p_booking,
        'One participant confirmed completion. Waiting for the other participant.');
      return;
    end if;
  end if;
  update public.bookings set status = 'completed', completed_at = now(), updated_at = now() where id = p_booking;
  perform private.booking_log(p_booking, 'accepted', 'completed', null);
  perform private.notify(case when me = bk.member_id then bk.companion_id else bk.member_id end,
    'booking_completed', 'Booking completed', format('%s · %s', bk.service_title, bk.reference), p_booking);
end;
$$;

-- Unanswered requests whose start time has passed expire and release their tokens. Expires the caller's own.
create function public.booking_expire_stale()
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare n int;
begin
  update public.bookings set status = 'expired', updated_at = now()
  where status in ('requested', 'pending') and starts_at <= now()
    and (select auth.uid()) in (member_id, companion_id);
  get diagnostics n = row_count;
  return n;
end;
$$;

-- Participant view of one booking's token state.
create function public.my_booking_tokens(p_booking uuid)
returns table (gross_tokens bigint, hold_status text, commission_pct numeric, creator_tokens bigint,
               commission_tokens bigint, policy_version text, confirmed_by_me boolean, confirmations int)
language sql
stable
security definer
set search_path = ''
as $$
  select q.gross_tokens, h.status, q.commission_pct, q.creator_tokens, q.commission_tokens, q.policy_version,
         exists (select 1 from public.booking_completion_confirmations c
                 where c.booking_id = p_booking and c.user_id = (select auth.uid())),
         (select count(*)::int from public.booking_completion_confirmations c where c.booking_id = p_booking)
  from public.booking_token_holds h
  join public.booking_token_quotes q on q.booking_id = h.booking_id
  where h.booking_id = p_booking and private.booking_participant(p_booking);
$$;

-- Creator summary: pending booking earnings in tokens. Not withdrawable, transferable or redeemable.
create function public.my_creator_booking_earnings()
returns table (pending_tokens bigint, settled_bookings bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.tokens), 0)::bigint, count(*) from public.creator_booking_earnings e
  where e.creator_id = (select auth.uid());
$$;

-- ===== Admin (role-checked, logged) =====
create function public.admin_set_booking_token_sandbox(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  update public.booking_token_settings set sandbox_spend_enabled = p_enabled, updated_by = (select auth.uid()),
    updated_at = now() where id = 1;
  perform private.log_action(case when p_enabled then 'booking_token_sandbox_on' else 'booking_token_sandbox_off' end,
    'settings', 'booking_tokens', null);
end;
$$;

-- Test tokens for tester accounts only, while the sandbox is on. Labelled sandbox_grant in the ledger.
create function public.admin_grant_sandbox_tokens(p_user uuid, p_tokens int, p_key text)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare entry bigint;
begin
  perform private.require_role('admin');
  if not coalesce((select sandbox_spend_enabled from public.booking_token_settings where id = 1), false) then
    raise exception 'The booking token sandbox is off.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.is_tester and not p.is_demo) then
    raise exception 'Sandbox tokens can only be granted to tester accounts.' using errcode = 'P0001';
  end if;
  if p_tokens is null or p_tokens < 1 or p_tokens > (select max_sandbox_grant from public.booking_token_settings
                                                      where id = 1) then
    raise exception 'Grant between 1 and the sandbox maximum.' using errcode = '22023';
  end if;
  entry := private.ledger_post(p_user, p_tokens, 'sandbox_grant', 'sandbox', null, 'sandbox_grant:' || p_key,
                               (select auth.uid()));
  perform private.log_action('sandbox_tokens_granted', 'user', p_user::text, null, jsonb_build_object('tokens', p_tokens));
  return entry;
end;
$$;

-- Moderator decision on a frozen hold: settle (creator share + commission) or refund the member.
create function public.admin_resolve_booking_tokens(p_booking uuid, p_action text, p_note text)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  if p_action not in ('settle', 'refund', 'unfreeze') then
    raise exception 'Action must be settle, refund or unfreeze.' using errcode = '22023';
  end if;
  if not exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking and h.status = 'frozen') then
    raise exception 'This booking has no frozen tokens.' using errcode = 'P0001';
  end if;
  if char_length(coalesce(btrim(p_note), '')) < 5 then
    raise exception 'Record a reason (at least 5 characters).' using errcode = '22023';
  end if;
  if p_action = 'settle' then
    perform private.booking_hold_settle(p_booking, true, p_note);
    -- The booking follows the decision (the status trigger finds the hold already settled).
    update public.bookings set status = 'completed', completed_at = coalesce(completed_at, now()), updated_at = now()
    where id = p_booking and status in ('accepted', 'disputed');
  elsif p_action = 'refund' then
    perform private.booking_hold_release(p_booking, p_note);
    update public.bookings set status = 'cancelled', cancelled_by = (select auth.uid()),
      cancel_reason = left('Refunded after review: ' || p_note, 500), updated_at = now()
    where id = p_booking and status in ('requested', 'pending', 'accepted', 'disputed');
  else
    update public.booking_token_holds set status = 'held', freeze_reason = null, updated_at = now()
    where booking_id = p_booking;
    insert into public.booking_token_hold_events (booking_id, event, tokens, note, actor)
    select p_booking, 'unfrozen', h.tokens, left(p_note, 300), (select auth.uid())
    from public.booking_token_holds h where h.booking_id = p_booking;
  end if;
  perform private.log_action('booking_tokens_' || p_action, 'booking', p_booking::text, p_note);
end;
$$;

-- Reconciliation: every hold balances (held = released or settled once; settled = creator + commission).
create function public.admin_booking_token_reconciliation()
returns table (booking_id uuid, hold_status text, held bigint, released bigint, creator bigint, commission bigint,
               balanced boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  select h.booking_id, h.status, h.tokens,
         coalesce((select sum(l.delta) from public.token_ledger l where l.idempotency_key = 'booking_refund:' || h.booking_id), 0)::bigint,
         coalesce((select e.tokens from public.creator_booking_earnings e where e.booking_id = h.booking_id), 0)::bigint,
         coalesce((select c.commission_tokens from public.platform_commission_entries c where c.booking_id = h.booking_id), 0)::bigint,
         case h.status
           when 'released' then not exists (select 1 from public.creator_booking_earnings e where e.booking_id = h.booking_id)
           when 'settled' then coalesce((select e.tokens from public.creator_booking_earnings e where e.booking_id = h.booking_id), 0)
                               + coalesce((select c.commission_tokens from public.platform_commission_entries c where c.booking_id = h.booking_id), 0)
                               = h.tokens
           else not exists (select 1 from public.creator_booking_earnings e where e.booking_id = h.booking_id)
         end
  from public.booking_token_holds h order by h.created_at desc limit 1000;
end;
$$;

do $$
declare f text;
begin
  foreach f in array array[
    'booking_token_quote(uuid, int)', 'booking_request_with_tokens(uuid, timestamptz, int, text, text, text)',
    'booking_expire_stale()', 'my_booking_tokens(uuid)', 'my_creator_booking_earnings()',
    'admin_set_booking_token_sandbox(boolean)', 'admin_grant_sandbox_tokens(uuid, int, text)',
    'admin_resolve_booking_tokens(uuid, text, text)', 'admin_booking_token_reconciliation()'
  ] loop
    execute format('revoke execute on function public.%s from public, anon', f);
    execute format('grant execute on function public.%s to authenticated', f);
  end loop;
end $$;

-- ======================================================================
-- FILE: supabase/migrations/20261126100000_play_billing_purchases.sql
-- sha256: f159a96d727fd6e67b4aba8e6d8ed2546b6785b27f4eadcdf411e11b12c0bef0
-- ======================================================================
-- Google Play purchase recording (docs/PLAY_BILLING_IMPLEMENTATION.md). Sandbox only. Append-only.
--
-- The API verifies every purchase token with the Google Play Developer API (server-only service account), then calls
-- these functions with the 'play_billing' integration secret, the way LiveKit webhooks work: members never write
-- purchases, wallet credits or entitlements. Only a one-way fingerprint of the purchase token is stored.
--
-- Fail closed:
--   * billing_settings.sandbox_enabled (admin) must be on, the product must be enabled, the purchase must be a Google
--     Play test purchase (license tester) and the member a tester account;
--   * real purchases are refused: financial_flags.token_purchases stays locked off (purchases_off constraint) and
--     billing_settings.live_enabled is locked off here as well.
-- Refunds/voids create compensating ledger entries; a shortfall (tokens already spent) is recorded for review and the
-- balance never goes negative.

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing'));

alter table public.token_ledger drop constraint token_ledger_reason_check;
alter table public.token_ledger add constraint token_ledger_reason_check check (reason in (
  'registration_bonus', 'like', 'message', 'voice_call', 'video_call', 'admin_adjustment', 'refund',
  'booking_hold', 'booking_refund', 'sandbox_grant', 'token_purchase', 'purchase_reversal'));

create table public.billing_settings (
  id smallint primary key default 1 check (id = 1),
  sandbox_enabled boolean not null default false,
  live_enabled boolean not null default false,
  updated_by uuid,
  updated_at timestamptz not null default now(),
  constraint live_billing_off check (not live_enabled)
);
insert into public.billing_settings (id) values (1);
alter table public.billing_settings enable row level security;
revoke all on public.billing_settings from anon, authenticated;
grant select on public.billing_settings to authenticated;
create policy "billing settings readable" on public.billing_settings for select to authenticated using (true);

-- Store product ids mapped to internal products. Token quantities come from token_package_catalog (snapshotted on
-- every purchase); subscriptions map to an entitlement plan. Disabled until an admin enables them for the sandbox.
create table public.store_products (
  product_id text primary key check (product_id ~ '^[a-z0-9][a-z0-9_.]{2,98}$'),
  provider text not null default 'google_play' check (provider in ('google_play')),
  kind text not null check (kind in ('token_package', 'subscription')),
  catalog_sku text references public.token_package_catalog (sku),
  plan_key text check (plan_key in ('monthly')),
  enabled boolean not null default false,
  updated_at timestamptz not null default now(),
  constraint kind_target check ((kind = 'token_package') = (catalog_sku is not null)
                                and (kind = 'subscription') = (plan_key is not null))
);
insert into public.store_products (product_id, kind, catalog_sku, plan_key) values
  ('rentmate_tokens_50', 'token_package', 'planning_50', null),
  ('rentmate_tokens_100', 'token_package', 'planning_100', null),
  ('rentmate_tokens_250', 'token_package', 'planning_250', null),
  ('rentmate_tokens_500', 'token_package', 'planning_500', null),
  ('rentmate_monthly', 'subscription', null, 'monthly');
alter table public.store_products enable row level security;
revoke all on public.store_products from anon, authenticated;
grant select on public.store_products to authenticated;
create policy "store products readable" on public.store_products for select to authenticated using (true);

create table public.store_purchases (
  id bigint generated always as identity primary key,
  provider text not null default 'google_play',
  product_id text not null references public.store_products (product_id),
  kind text not null,
  user_id uuid not null,                          -- no foreign key: kept for accounting after account deletion
  token_fingerprint text not null unique check (token_fingerprint ~ '^[0-9a-f]{64}$'),
  order_id text check (char_length(order_id) <= 100),
  test_purchase boolean not null,
  quantity int not null default 1 check (quantity between 1 and 10),
  catalog_sku text,
  catalog_token_quantity int,
  catalog_price_inr_paise int,
  tokens_granted bigint not null default 0 check (tokens_granted >= 0),
  ledger_entry bigint,
  status text not null check (status in ('credited', 'entitled', 'revoked', 'revoked_shortfall')),
  acknowledged_at timestamptz,
  consumed_at timestamptz,
  purchased_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index store_purchases_user on public.store_purchases (user_id, created_at desc);
alter table public.store_purchases enable row level security;
revoke all on public.store_purchases from anon, authenticated;
-- Members see their own purchases, never the purchase-token fingerprint.
grant select (id, product_id, kind, user_id, order_id, test_purchase, quantity, catalog_sku, catalog_token_quantity,
  catalog_price_inr_paise, tokens_granted, status, acknowledged_at, consumed_at, purchased_at, created_at)
  on public.store_purchases to authenticated;
create policy "purchases read own" on public.store_purchases for select to authenticated
  using (user_id = (select auth.uid()));

create table public.store_purchase_events (
  id bigint generated always as identity primary key,
  purchase_id bigint references public.store_purchases (id),
  token_fingerprint text not null,
  event text not null check (event in ('credited', 'entitled', 'replayed', 'refused', 'token_reused', 'acknowledged',
                                       'consumed', 'revoked', 'revoked_shortfall', 'subscription_updated')),
  detail text check (char_length(detail) <= 300),
  created_at timestamptz not null default now()
);
alter table public.store_purchase_events enable row level security;
revoke all on public.store_purchase_events from anon, authenticated;
create trigger append_only before update or delete on public.store_purchase_events
  for each row execute function private.accounting_append_only();

create table private.rtdn_messages (
  message_id text primary key check (char_length(message_id) between 1 and 200),
  received_at timestamptz not null default now()
);

create function private.purchase_event(p_purchase bigint, p_fp text, p_event text, p_detail text)
returns void
language sql
security definer
set search_path = ''
as $$
  insert into public.store_purchase_events (purchase_id, token_fingerprint, event, detail)
  values (p_purchase, p_fp, p_event, left(p_detail, 300));
$$;
revoke execute on function private.purchase_event(bigint, text, text, text) from public, anon, authenticated;

-- Records one verified Google Play purchase. The API has already checked the token with Google; p_state is Google's
-- purchaseState (0 purchased, 1 cancelled, 2 pending) or, for subscriptions, the entitlement status it derived.
-- Returns {"outcome": ..., "tokens": n}. Idempotent per purchase token fingerprint.
create function public.billing_record_play_purchase(
  p_secret text, p_user uuid, p_product text, p_fingerprint text, p_order text, p_state text, p_test boolean,
  p_quantity int, p_purchased_at timestamptz, p_period_end timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  prod public.store_products;
  cat public.token_package_catalog;
  prior public.store_purchases;
  pid bigint;
  tokens bigint;
  entry bigint;
begin
  if not private.integration_secret_ok('play_billing', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  if p_fingerprint is null or p_fingerprint !~ '^[0-9a-f]{64}$' or p_user is null then
    raise exception 'Invalid purchase.' using errcode = '22023';
  end if;
  perform pg_advisory_xact_lock(hashtextextended('store_purchase:' || p_fingerprint, 0));
  select * into prior from public.store_purchases where token_fingerprint = p_fingerprint;
  if prior.id is not null then
    if prior.user_id <> p_user then
      perform private.purchase_event(prior.id, p_fingerprint, 'token_reused', 'presented by another account');
      perform private.log_action('purchase_token_reused', 'user', p_user::text, null);
      return jsonb_build_object('outcome', 'token_reused', 'tokens', 0);
    end if;
    if prior.kind = 'subscription' and p_state in ('active', 'grace', 'expired', 'revoked') then
      -- Losing access always applies; renewing it needs the sandbox on and a revoked entitlement stays revoked.
      if p_state in ('active', 'grace') and (prior.status = 'revoked'
          or not coalesce((select sandbox_enabled from public.billing_settings where id = 1), false)) then
        perform private.purchase_event(prior.id, p_fingerprint, 'refused', 'renewal not applied: ' || prior.status);
        return jsonb_build_object('outcome', 'not_applied', 'status', prior.status, 'tokens', 0);
      end if;
      update public.subscription_entitlements
         set status = p_state, current_period_end = coalesce(p_period_end, current_period_end), updated_at = now(),
             verified_at = now()
       where provider = 'google_play' and provider_purchase_id = p_fingerprint;
      perform private.purchase_event(prior.id, p_fingerprint, 'subscription_updated', p_state);
      return jsonb_build_object('outcome', 'subscription_updated', 'status', p_state, 'tokens', 0);
    end if;
    perform private.purchase_event(prior.id, p_fingerprint, 'replayed', null);
    return jsonb_build_object('outcome', 'already_recorded', 'status', prior.status, 'tokens', prior.tokens_granted);
  end if;

  select * into prod from public.store_products where product_id = p_product;
  if prod.product_id is null or not prod.enabled then
    perform private.purchase_event(null, p_fingerprint, 'refused', 'product not enabled: ' || coalesce(p_product, ''));
    return jsonb_build_object('outcome', 'product_not_enabled', 'tokens', 0);
  end if;
  if not coalesce((select sandbox_enabled from public.billing_settings where id = 1), false) then
    perform private.purchase_event(null, p_fingerprint, 'refused', 'billing sandbox off');
    return jsonb_build_object('outcome', 'billing_disabled', 'tokens', 0);
  end if;
  -- Real purchases stay refused until live billing is approved (financial_flags.token_purchases is locked off).
  if not coalesce(p_test, false) or (select token_purchases from public.financial_flags where id = 1) then
    perform private.purchase_event(null, p_fingerprint, 'refused', 'not a test purchase');
    return jsonb_build_object('outcome', 'live_purchases_disabled', 'tokens', 0);
  end if;
  if not exists (select 1 from public.profiles p where p.id = p_user and p.is_tester and not p.is_demo) then
    perform private.purchase_event(null, p_fingerprint, 'refused', 'not a tester account');
    return jsonb_build_object('outcome', 'not_a_tester', 'tokens', 0);
  end if;

  if prod.kind = 'token_package' then
    if p_state is distinct from 'purchased' then
      return jsonb_build_object('outcome', 'not_purchased', 'state', p_state, 'tokens', 0); -- pending/cancelled
    end if;
    select * into cat from public.token_package_catalog where sku = prod.catalog_sku;
    tokens := cat.token_quantity::bigint * greatest(coalesce(p_quantity, 1), 1);
    insert into public.store_purchases (product_id, kind, user_id, token_fingerprint, order_id, test_purchase, quantity,
      catalog_sku, catalog_token_quantity, catalog_price_inr_paise, tokens_granted, status, purchased_at)
    values (prod.product_id, prod.kind, p_user, p_fingerprint, left(p_order, 100), true, greatest(coalesce(p_quantity, 1), 1),
      cat.sku, cat.token_quantity, cat.price_inr_paise, tokens, 'credited', p_purchased_at)
    returning id into pid;
    entry := private.ledger_post(p_user, tokens, 'token_purchase', 'store_purchase', pid::text, 'store_purchase:' || p_fingerprint);
    update public.store_purchases set ledger_entry = entry where id = pid;
    perform private.purchase_event(pid, p_fingerprint, 'credited', tokens || ' tokens (test purchase)');
    return jsonb_build_object('outcome', 'credited', 'tokens', tokens, 'balance',
                              (select balance from public.token_wallets where user_id = p_user));
  end if;

  -- Subscription: entitlement only from verified Play state.
  if p_state not in ('active', 'grace') or p_period_end is null or p_period_end <= now() then
    return jsonb_build_object('outcome', 'not_entitled', 'state', p_state, 'tokens', 0);
  end if;
  insert into public.store_purchases (product_id, kind, user_id, token_fingerprint, order_id, test_purchase, status,
    purchased_at)
  values (prod.product_id, prod.kind, p_user, p_fingerprint, left(p_order, 100), true, 'entitled', p_purchased_at)
  returning id into pid;
  insert into public.subscription_entitlements (user_id, plan_key, status, provider, provider_purchase_id,
    current_period_start, current_period_end, verified_at)
  values (p_user, prod.plan_key, p_state, 'google_play', p_fingerprint, coalesce(p_purchased_at, now()), p_period_end,
    now());
  perform private.purchase_event(pid, p_fingerprint, 'entitled', p_state || ' until ' || p_period_end);
  return jsonb_build_object('outcome', 'entitled', 'status', p_state, 'tokens', 0);
end;
$$;

-- Records that the API acknowledged (and for token packages consumed) the purchase with Google. Retry-safe.
create function public.billing_mark_completed(p_secret text, p_fingerprint text, p_consumed boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare p public.store_purchases;
begin
  if not private.integration_secret_ok('play_billing', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  update public.store_purchases
     set acknowledged_at = coalesce(acknowledged_at, now()),
         consumed_at = case when p_consumed then coalesce(consumed_at, now()) else consumed_at end,
         updated_at = now()
   where token_fingerprint = p_fingerprint
  returning * into p;
  if p.id is not null then
    perform private.purchase_event(p.id, p_fingerprint, case when p_consumed then 'consumed' else 'acknowledged' end, null);
  end if;
end;
$$;

-- Refund, void or revocation reported by Google (after the API re-fetched the purchase). Compensating entries only.
create function public.billing_revoke_play_purchase(p_secret text, p_fingerprint text, p_reason text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  p public.store_purchases;
  bal bigint;
  back bigint;
  entry bigint;
begin
  if not private.integration_secret_ok('play_billing', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into p from public.store_purchases where token_fingerprint = p_fingerprint for update;
  if p.id is null then return jsonb_build_object('outcome', 'unknown_purchase'); end if;
  if p.status in ('revoked', 'revoked_shortfall') then return jsonb_build_object('outcome', 'already_revoked'); end if;
  if p.kind = 'subscription' then
    update public.subscription_entitlements set status = 'revoked', updated_at = now()
    where provider = 'google_play' and provider_purchase_id = p_fingerprint;
    update public.store_purchases set status = 'revoked', updated_at = now() where id = p.id;
    perform private.purchase_event(p.id, p_fingerprint, 'revoked', p_reason);
    return jsonb_build_object('outcome', 'revoked');
  end if;
  bal := coalesce((select balance from public.token_wallets where user_id = p.user_id), 0);
  back := least(bal, p.tokens_granted);
  if back > 0 then
    entry := private.ledger_post(p.user_id, -back, 'purchase_reversal', 'store_purchase', p.id::text,
                                 'purchase_reversal:' || p_fingerprint);
  end if;
  update public.store_purchases set status = case when back < p.tokens_granted then 'revoked_shortfall' else 'revoked' end,
    updated_at = now() where id = p.id;
  perform private.purchase_event(p.id, p_fingerprint, case when back < p.tokens_granted then 'revoked_shortfall' else 'revoked' end,
    coalesce(p_reason, '') || ' reversed ' || back || ' of ' || p.tokens_granted);
  if back < p.tokens_granted then
    perform private.log_action('purchase_reversal_shortfall', 'user', p.user_id::text, p_reason,
      jsonb_build_object('granted', p.tokens_granted, 'reversed', back));
  end if;
  return jsonb_build_object('outcome', case when back < p.tokens_granted then 'revoked_shortfall' else 'revoked' end,
                            'reversed', back);
end;
$$;

-- RTDN deduplication: true the first time a Pub/Sub message id is seen.
create function public.billing_rtdn_first_seen(p_secret text, p_message_id text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
begin
  if not private.integration_secret_ok('play_billing', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  insert into private.rtdn_messages (message_id) values (p_message_id) on conflict do nothing;
  return found;
end;
$$;

-- RTDN names a purchase token; the API needs to know which member and product it belongs to before re-fetching it.
create function public.billing_purchase_by_fingerprint(p_secret text, p_fingerprint text)
returns table (user_id uuid, product_id text, kind text, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if not private.integration_secret_ok('play_billing', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  return query select p.user_id, p.product_id, p.kind, p.status from public.store_purchases p
  where p.token_fingerprint = p_fingerprint;
end;
$$;

revoke execute on function public.billing_record_play_purchase(text, uuid, text, text, text, text, boolean, int, timestamptz, timestamptz) from public;
revoke execute on function public.billing_mark_completed(text, text, boolean) from public;
revoke execute on function public.billing_revoke_play_purchase(text, text, text) from public;
revoke execute on function public.billing_rtdn_first_seen(text, text) from public;
revoke execute on function public.billing_purchase_by_fingerprint(text, text) from public;
-- The API calls these with the publishable key (it holds no privileged database key); the secret is the guard.
grant execute on function public.billing_record_play_purchase(text, uuid, text, text, text, text, boolean, int, timestamptz, timestamptz) to anon, authenticated;
grant execute on function public.billing_mark_completed(text, text, boolean) to anon, authenticated;
grant execute on function public.billing_revoke_play_purchase(text, text, text) to anon, authenticated;
grant execute on function public.billing_rtdn_first_seen(text, text) to anon, authenticated;
grant execute on function public.billing_purchase_by_fingerprint(text, text) to anon, authenticated;

-- Admin: sandbox switch and per-product enablement (logged).
create function public.admin_set_billing_sandbox(p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  update public.billing_settings set sandbox_enabled = p_enabled, updated_by = (select auth.uid()), updated_at = now()
  where id = 1;
  perform private.log_action(case when p_enabled then 'billing_sandbox_on' else 'billing_sandbox_off' end,
    'settings', 'billing', null);
end;
$$;

create function public.admin_set_store_product_enabled(p_product text, p_enabled boolean)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  update public.store_products set enabled = p_enabled, updated_at = now() where product_id = p_product;
  if not found then raise exception 'Unknown product.' using errcode = 'P0001'; end if;
  perform private.log_action(case when p_enabled then 'store_product_enabled' else 'store_product_disabled' end,
    'store_product', p_product, null);
end;
$$;
revoke execute on function public.admin_set_billing_sandbox(boolean) from public, anon;
revoke execute on function public.admin_set_store_product_enabled(text, boolean) from public, anon;
grant execute on function public.admin_set_billing_sandbox(boolean) to authenticated;
grant execute on function public.admin_set_store_product_enabled(text, boolean) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261126110000_admin_role_tiers.sql
-- sha256: 56d72fe8e18432b7bfdcbed5388f96077c6ea999fced804830a29a3c05d02fa1
-- ======================================================================
-- Staff role tiers: super_admin > master_admin > sub_admin > agent > member (no role). Append-only.
--
-- Existing roles keep their meaning and every existing check keeps working, because private.has_role compares ranks:
--   super_admin 50 | master_admin 40 = admin 40 (legacy) | sub_admin 30 = moderator 30 (legacy) | agent 20
-- has_role('admin') is true for master_admin and super_admin; has_role('moderator') also for sub_admin; the new
-- has_role('agent') is true for every staff tier. MFA (private.mfa_satisfied) still applies to all of them, and every
-- staff row counts as privileged for the MFA policy (private.is_privileged reads any user_roles row).
--
-- Granting a tier (admin_grant_staff_role): only roles ranked strictly below your own, to people ranked below you,
-- never yourself. super_admin is granted only by the database owner (SQL editor), never through the API.

alter table private.user_roles drop constraint user_roles_role_check;
alter table private.user_roles add constraint user_roles_role_check
  check (role in ('super_admin', 'master_admin', 'admin', 'sub_admin', 'moderator', 'agent'));

create function private.role_rank(p_role text)
returns int
language sql
immutable
set search_path = ''
as $$
  select case p_role
    when 'super_admin' then 50
    when 'master_admin' then 40 when 'admin' then 40
    when 'sub_admin' then 30 when 'moderator' then 30
    when 'agent' then 20
    else 0 end;
$$;
revoke execute on function private.role_rank(text) from public;

create function private.rank_of(p_user uuid)
returns int
language sql
stable
security definer
set search_path = ''
as $$ select coalesce(max(private.role_rank(r.role)), 0) from private.user_roles r where r.user_id = p_user; $$;
revoke execute on function private.rank_of(uuid) from public;

-- Same name, arguments and grants as before (RLS policies reference it directly).
create or replace function private.has_role(p_role text)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select private.role_rank(p_role) > 0
     and private.rank_of((select auth.uid())) >= private.role_rank(p_role)
     and private.mfa_satisfied();
$$;

-- Granting a staff tier: only roles ranked strictly below your own, only to people ranked below you, never to
-- yourself. Insert-only on purpose: migrations here may not delete data (scripts/policy-check.mjs), so removing a
-- tier is done by the database owner until a reviewed migration adds it (see docs/RENTMATE_REMAINING_TASKS.md).
-- public.admin_set_role is unchanged and still grants and removes the legacy admin and moderator roles.
create function public.admin_grant_staff_role(p_user uuid, p_role text)
returns void
language plpgsql security definer set search_path = ''
as $$
declare
  mine int := private.rank_of((select auth.uid()));
begin
  if not private.has_role('sub_admin') then
    raise exception 'This needs a staff admin role' using errcode = '42501';
  end if;
  if p_role not in ('master_admin', 'sub_admin', 'agent') then
    raise exception 'Unknown staff role' using errcode = '22023';
  end if;
  if p_user = (select auth.uid()) then
    raise exception 'You cannot change your own roles' using errcode = '42501';
  end if;
  if private.role_rank(p_role) >= mine then
    raise exception 'You can only grant roles below your own' using errcode = '42501';
  end if;
  if private.rank_of(p_user) >= mine then
    raise exception 'You cannot change the roles of someone at or above your level' using errcode = '42501';
  end if;
  if not exists (select 1 from auth.users u where u.id = p_user) then
    raise exception 'Unknown member' using errcode = 'P0001';
  end if;
  insert into private.user_roles (user_id, role, granted_by) values (p_user, p_role, (select auth.uid()))
  on conflict do nothing;
  perform private.log_action('role_granted', 'user', p_user::text, p_role);
end;
$$;
revoke execute on function public.admin_grant_staff_role(uuid, text) from public, anon;
grant execute on function public.admin_grant_staff_role(uuid, text) to authenticated;

-- Your roles plus the legacy capability names they imply, so existing admin screens (which look for 'admin' or
-- 'moderator') keep working for the new tiers.
create or replace function public.my_live_roles()
returns text[]
language sql stable security definer set search_path = ''
as $$
  with mine as (
    select r.role from private.user_roles r where r.user_id = (select auth.uid())
    union select 'admin' where private.rank_of((select auth.uid())) >= 40
    union select 'moderator' where private.rank_of((select auth.uid())) >= 30
  )
  select coalesce(array_agg(role order by role), '{}') from mine;
$$;

-- Highest staff tier of the caller (null for members).
create function public.my_staff_tier()
returns text
language sql stable security definer set search_path = ''
as $$
  select case private.rank_of((select auth.uid()))
    when 50 then 'super_admin' when 40 then 'master_admin' when 30 then 'sub_admin' when 20 then 'agent' end;
$$;
revoke execute on function public.my_staff_tier() from public, anon;
grant execute on function public.my_staff_tier() to authenticated;

-- Staff directory for admins: who holds which role. No contact details.
create function public.admin_list_staff()
returns table (user_id uuid, role text, granted_by uuid, granted_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('sub_admin');
  return query select r.user_id, r.role, r.granted_by, r.granted_at from private.user_roles r
    order by private.role_rank(r.role) desc, r.granted_at;
end;
$$;
revoke execute on function public.admin_list_staff() from public, anon;
grant execute on function public.admin_list_staff() to authenticated;

-- Support agents triage member reports: category, time and linked booking only. They never see the reporter, the
-- free-text details or the reported person's profile; moderators (sub_admin and above) handle the case itself.
create function public.support_report_queue(p_limit int default 100)
returns table (id uuid, reason text, created_at timestamptz, booking_id uuid, has_details boolean, escalated boolean)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('agent');
  return query
    select r.id, r.reason, r.created_at, r.booking_id, char_length(r.details) > 0,
           exists (select 1 from public.moderation_actions m
                   where m.action = 'report_escalated' and m.target_type = 'report' and m.target_id = r.id::text)
    from public.reports r
    order by r.created_at desc
    limit least(greatest(coalesce(p_limit, 100), 1), 500);
end;
$$;
revoke execute on function public.support_report_queue(int) from public, anon;
grant execute on function public.support_report_queue(int) to authenticated;

create function public.support_escalate_report(p_report uuid, p_note text)
returns void
language plpgsql security definer set search_path = ''
as $$
begin
  perform private.require_role('agent');
  if not exists (select 1 from public.reports where id = p_report) then
    raise exception 'Unknown report' using errcode = 'P0001';
  end if;
  if char_length(coalesce(trim(p_note), '')) not between 5 and 500 then
    raise exception 'Add a note of 5 to 500 characters' using errcode = '22023';
  end if;
  perform private.log_action('report_escalated', 'report', p_report::text, trim(p_note));
end;
$$;
revoke execute on function public.support_escalate_report(uuid, text) from public, anon;
grant execute on function public.support_escalate_report(uuid, text) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261126120000_booking_expiry_job.sql
-- sha256: 3b38ccab1252aa858532597aa2933663487184268af5e7e6c3a59495fcd89e4d
-- ======================================================================
-- System-wide expiry of unanswered booking requests (refunds their token holds). Append-only.
--
-- public.booking_expire_stale() only expires the caller's own bookings, so a request nobody opens again would keep
-- its tokens on hold. The API server now runs public.booking_jobs_expire every minute with the 'booking_jobs'
-- integration secret (the same narrow-capability pattern as LiveKit and Play Billing; no privileged database key).
-- The booking_token_lifecycle trigger refunds each hold exactly once (idempotent ledger key).

alter table private.integration_secrets drop constraint integration_secrets_name_check;
alter table private.integration_secrets add constraint integration_secrets_name_check
  check (name in ('livekit_webhook', 'play_billing', 'booking_jobs'));

create table private.booking_job_runs (
  id bigint generated always as identity primary key,
  job text not null check (job in ('expire')),
  affected int not null check (affected >= 0),
  ran_at timestamptz not null default now()
);

create function public.booking_jobs_expire(p_secret text, p_limit int default 500)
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
  with stale as (
    select id from public.bookings
    where status in ('requested', 'pending') and starts_at <= now()
    order by starts_at
    limit least(greatest(coalesce(p_limit, 500), 1), 2000)
    for update skip locked
  )
  update public.bookings b set status = 'expired', updated_at = now()
  from stale where b.id = stale.id;
  get diagnostics n = row_count;
  if n > 0 then
    insert into private.booking_job_runs (job, affected) values ('expire', n);
  end if;
  return n;
end;
$$;
revoke execute on function public.booking_jobs_expire(text, int) from public;
-- The API calls it with the publishable key; the secret is the guard.
grant execute on function public.booking_jobs_expire(text, int) to anon, authenticated;

-- Admin view of recent job runs (for the reconciliation screen).
create function public.admin_booking_job_runs(p_limit int default 50)
returns table (job text, affected int, ran_at timestamptz)
language plpgsql stable security definer set search_path = ''
as $$
begin
  perform private.require_role('sub_admin');
  return query select r.job, r.affected, r.ran_at from private.booking_job_runs r
    order by r.ran_at desc limit least(greatest(coalesce(p_limit, 50), 1), 500);
end;
$$;
revoke execute on function public.admin_booking_job_runs(int) from public, anon;
grant execute on function public.admin_booking_job_runs(int) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261126130000_revoke_anon_social_reads.sql
-- sha256: d0bddd8794165e21c61512b535013d5f2e63de06cc4f06cddd24968b6ac33f20
-- ======================================================================
-- Defence in depth: signed-out (anon) sessions get no table privilege on private social data. RLS already returns no
-- rows to anon (every policy is scoped to authenticated users and auth.uid()); this removes the leftover default
-- SELECT grants so a future policy mistake cannot expose them. Append-only.
revoke select on public.blocks, public.likes, public.matches, public.messages, public.passes, public.reports from anon;

-- ======================================================================
-- FILE: supabase/migrations/20261126140000_booking_checkin_and_settlement.sql
-- sha256: 6a198eb0f8ad3d4681641fcbd3a2a284d14f7a6826d2a4b8ec03c95a9a17cd95
-- ======================================================================
-- Meetup check-in codes and automatic settlement of finished token bookings (sandbox). Append-only.
--
-- Before this, an accepted token booking whose time had passed stayed on hold until BOTH participants tapped
-- "complete". If either forgot, the member's tokens were held indefinitely and the companion was never credited.
--
-- Check-in: inside the meetup window the member opens a one-time 6-digit code and shows it to the companion, who
-- enters it. The code is stored only as a hash, each code allows 5 wrong tries, and only the member can issue one.
--
-- Settlement job (booking_jobs integration secret, run by the API every minute): once an accepted token booking
-- has been over for the dispute window (default 24 hours) with its hold still 'held':
--   * if the meetup was checked in, or the member confirmed completion, the booking completes and the hold
--     settles through the existing lifecycle trigger (exactly once, as before);
--   * otherwise nothing settles: the hold is frozen for a moderator, who decides with admin_resolve_booking_tokens.
-- A companion's confirmation alone never settles tokens. Disputes and reports still freeze holds as before.

alter table public.bookings add column checked_in_at timestamptz;

alter table public.booking_token_settings
  add column dispute_window_hours int not null default 24 check (dispute_window_hours between 1 and 168);

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review'));

alter table private.booking_job_runs drop constraint booking_job_runs_job_check;
alter table private.booking_job_runs add constraint booking_job_runs_job_check
  check (job in ('expire', 'settle', 'review'));

create table private.booking_checkin_codes (
  booking_id uuid primary key references public.bookings (id) on delete cascade,
  code_hash text check (code_hash is null or code_hash ~ '^[0-9a-f]{64}$'),
  attempts int not null default 0 check (attempts between 0 and 5),
  issues int not null default 1 check (issues between 1 and 10),
  issued_at timestamptz not null default now(),
  used_at timestamptz
);
alter table private.booking_checkin_codes enable row level security;
revoke all on private.booking_checkin_codes from public, anon, authenticated;

create function private.checkin_hash(p_booking uuid, p_code text)
returns text
language sql
immutable
set search_path = ''
as $$
  select encode(sha256(convert_to('rentmate-checkin:' || p_booking::text || ':' || p_code, 'UTF8')), 'hex');
$$;
revoke execute on function private.checkin_hash(uuid, text) from public, anon, authenticated;

-- The window opens 30 minutes before the start and closes at the end of the booking.
create function private.checkin_window_open(bk public.bookings)
returns boolean
language sql
stable
set search_path = ''
as $$
  select bk.status = 'accepted' and now() >= bk.starts_at - interval '30 minutes' and now() <= bk.ends_at;
$$;
revoke execute on function private.checkin_window_open(public.bookings) from public, anon, authenticated;

-- Member only. Each call issues a fresh code (the old one stops working) and resets the wrong-try count.
create function public.booking_checkin_code(p_booking uuid)
returns text
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
  code text;
  n int;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.member_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.checked_in_at is not null then
    raise exception 'This meetup is already checked in.' using errcode = 'P0001';
  end if;
  if not private.checkin_window_open(bk) then
    raise exception 'Check-in opens 30 minutes before the booking and closes when it ends.' using errcode = 'P0001';
  end if;
  select issues into n from private.booking_checkin_codes where booking_id = p_booking for update;
  if n >= 10 then
    raise exception 'Too many check-in codes for this booking. Contact support.' using errcode = 'P0001';
  end if;
  -- 32 random bits from gen_random_uuid() (a strong random source), reduced to six digits.
  code := lpad((('x' || substr(replace(gen_random_uuid()::text, '-', ''), 1, 8))::bit(32)::bigint % 1000000)::text,
               6, '0');
  insert into private.booking_checkin_codes (booking_id, code_hash)
  values (p_booking, private.checkin_hash(p_booking, code))
  on conflict (booking_id) do update
    set code_hash = excluded.code_hash, attempts = 0, issues = private.booking_checkin_codes.issues + 1,
        issued_at = now();
  return code;
end;
$$;
revoke execute on function public.booking_checkin_code(uuid) from public, anon;
grant execute on function public.booking_checkin_code(uuid) to authenticated;

-- Companion only. Returns false for a wrong code (the try is counted, so it must not raise and roll back).
create function public.booking_check_in(p_booking uuid, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
  c private.booking_checkin_codes;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.companion_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.checked_in_at is not null then
    return true;
  end if;
  if not private.checkin_window_open(bk) then
    raise exception 'Check-in opens 30 minutes before the booking and closes when it ends.' using errcode = 'P0001';
  end if;
  if coalesce(p_code, '') !~ '^[0-9]{6}$' then
    raise exception 'Enter the 6-digit code from the member''s app.' using errcode = '22023';
  end if;
  select * into c from private.booking_checkin_codes where booking_id = p_booking for update;
  if c.booking_id is null or c.code_hash is null then
    raise exception 'Ask the member to open their check-in code first.' using errcode = 'P0001';
  end if;
  if c.attempts >= 5 then
    raise exception 'Too many wrong codes. Ask the member for a new code.' using errcode = 'P0001';
  end if;
  if c.code_hash <> private.checkin_hash(p_booking, p_code) then
    update private.booking_checkin_codes set attempts = attempts + 1 where booking_id = p_booking;
    return false;
  end if;
  update private.booking_checkin_codes set code_hash = null, used_at = now() where booking_id = p_booking;
  update public.bookings set checked_in_at = now(), updated_at = now() where id = p_booking;
  perform private.booking_system_message(p_booking, 'Meetup check-in confirmed.');
  perform private.notify(bk.member_id, 'booking_checked_in', 'Meetup checked in',
    format('%s · %s', bk.service_title, bk.reference), p_booking);
  return true;
end;
$$;
revoke execute on function public.booking_check_in(uuid, text) from public, anon;
grant execute on function public.booking_check_in(uuid, text) to authenticated;

-- System-wide settlement of finished token bookings. Guarded by the booking_jobs integration secret.
create function public.booking_jobs_settle(p_secret text, p_limit int default 200)
returns table (completed int, held_for_review int)
language plpgsql
security definer
set search_path = ''
as $$
declare
  win int;
  bk record;
  n_done int := 0;
  n_review int := 0;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select s.dispute_window_hours into win from public.booking_token_settings s where s.id = 1;
  win := coalesce(win, 24);
  for bk in
    select b.id, b.member_id, b.companion_id, b.service_title, b.reference, b.checked_in_at
    from public.bookings b
    join public.booking_token_holds h on h.booking_id = b.id
    where b.status = 'accepted' and h.status = 'held' and b.ends_at <= now() - make_interval(hours => win)
    order by b.ends_at
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    for update of b skip locked
  loop
    if bk.checked_in_at is not null or exists (
         select 1 from public.booking_completion_confirmations c
         where c.booking_id = bk.id and c.user_id = bk.member_id) then
      -- The lifecycle trigger settles the hold and posts the system message.
      update public.bookings set status = 'completed', completed_at = now(), updated_at = now() where id = bk.id;
      perform private.booking_log(bk.id, 'accepted', 'completed',
        case when bk.checked_in_at is not null then 'Completed automatically: checked in, no dispute'
             else 'Completed automatically: member confirmed, no dispute' end);
      perform private.notify(bk.member_id, 'booking_completed', 'Booking completed',
        format('%s · %s', bk.service_title, bk.reference), bk.id);
      perform private.notify(bk.companion_id, 'booking_completed', 'Booking completed',
        format('%s · %s', bk.service_title, bk.reference), bk.id);
      n_done := n_done + 1;
    else
      perform private.booking_hold_freeze(bk.id, 'No check-in or member confirmation after the meetup');
      perform private.booking_system_message(bk.id,
        'No check-in or confirmation was recorded, so a moderator will review this booking before any tokens move.');
      perform private.notify(bk.member_id, 'booking_under_review', 'Booking under review',
        format('%s · %s', bk.service_title, bk.reference), bk.id);
      perform private.notify(bk.companion_id, 'booking_under_review', 'Booking under review',
        format('%s · %s', bk.service_title, bk.reference), bk.id);
      n_review := n_review + 1;
    end if;
  end loop;
  if n_done > 0 then
    insert into private.booking_job_runs (job, affected) values ('settle', n_done);
  end if;
  if n_review > 0 then
    insert into private.booking_job_runs (job, affected) values ('review', n_review);
  end if;
  completed := n_done;
  held_for_review := n_review;
  return next;
end;
$$;
revoke execute on function public.booking_jobs_settle(text, int) from public;
-- The API calls it with the publishable key; the secret is the guard (same as booking_jobs_expire).
grant execute on function public.booking_jobs_settle(text, int) to anon, authenticated;

-- Admins tune the window (1 to 168 hours).
create function public.admin_set_booking_dispute_window(p_hours int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  if p_hours is null or p_hours not between 1 and 168 then
    raise exception 'The dispute window must be between 1 and 168 hours.' using errcode = '22023';
  end if;
  update public.booking_token_settings set dispute_window_hours = p_hours, updated_by = (select auth.uid()),
    updated_at = now() where id = 1;
  perform private.log_action('booking_dispute_window_set', 'settings', 'booking_tokens', p_hours::text);
end;
$$;
revoke execute on function public.admin_set_booking_dispute_window(int) from public, anon;
grant execute on function public.admin_set_booking_dispute_window(int) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261126150000_live_room_for_restricted.sql
-- sha256: 2ff14e1e2c4e5069c265bfac087ee57fdda123be321921eee4423c2da5fffcbf
-- ======================================================================
-- Restrict live room details to the people the API's live flows serve (finding SEC-2). Append-only.
--
-- public.live_room_for returned any stream's room name, provider and creator to any signed-in member, including
-- for streams that member could not watch (ended, blocked, emergency stop). A room name cannot join a room without
-- a server-signed LiveKit token, so this was information disclosure only, but nothing needs it.
--
-- It now answers only:
--   * the stream's creator;
--   * moderators (the host controls run as moderators too);
--   * a guest the host invited (invited or accepted);
--   * a viewer who could watch now, ignoring only the country check: the API runs live_watch_check with the
--     viewer's country before it issues any token, and this function never sees the country.
-- Everyone else gets no row, which the API already answers as "stream_not_found".

create or replace function public.live_room_for(p_stream uuid)
returns table (room_name text, provider_key text, creator_id uuid, explicit boolean, status text)
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
begin
  if me is null then
    return;
  end if;
  return query
    select s.room_name, s.provider_key, s.creator_id, private.is_explicit(s.category), s.status
    from public.live_streams s
    where s.id = p_stream
      and (s.creator_id = me
           or private.has_role('moderator')
           or exists (select 1 from public.live_guest_invites g
                      where g.stream_id = s.id and g.guest_id = me and g.status in ('invited', 'accepted'))
           or private.watch_problems(s.id, me, null) <@ array['country_unknown']::text[]);
end;
$$;
revoke execute on function public.live_room_for(uuid) from public, anon;
grant execute on function public.live_room_for(uuid) to authenticated;

-- Members could also read room_name straight from the table for any visible stream. No client reads it (the web
-- and Android apps select named columns), so members keep every column except room_name. Row access is unchanged.
revoke select on public.live_streams from authenticated;
grant select (id, creator_id, provider_key, title, category, scheduled_at, status, participants, countries_allowed,
              started_at, ended_at, terminated_by, termination_reason, created_at)
  on public.live_streams to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261126160000_booking_settlement_reversal.sql
-- sha256: b8a6006e38d0cb97d513c8952502b0f502da7ea2eec729d3f357ae3e58cbf0c8
-- ======================================================================
-- Admin decision on disputes raised after a booking settled (finding SEC-1). Sandbox tokens only. Append-only.
--
-- A participant may dispute a completed booking for 7 days. Once the hold has settled, the dispute froze nothing,
-- and there was no way to correct the outcome: the tokens had already become the creator's pending earnings and
-- the platform's commission. Pending earnings cannot be withdrawn, transferred or paid out (that stays locked), so
-- a correction can still be made entirely inside the token ledger.
--
-- public.admin_decide_settled_dispute(booking, action, note), admins only, for a 'disputed' booking whose hold
-- has 'settled':
--   * 'reverse': the member gets the gross tokens back (ledger key booking_reversal:<id>, so at most once), and
--     one append-only reversal row cancels the creator's pending earnings and the commission for that booking.
--     The booking is cancelled. Nothing is edited or deleted: the earnings and commission rows stay as written.
--   * 'uphold': the booking returns to completed; tokens stay where they are.
-- Every decision is recorded in the admin action log and both participants are notified.

create table public.booking_settlement_reversals (
  id bigint generated always as identity primary key,
  booking_id uuid not null unique references public.bookings (id) on delete restrict,
  member_tokens_refunded bigint not null check (member_tokens_refunded > 0),
  creator_tokens_reversed bigint not null check (creator_tokens_reversed >= 0),
  commission_tokens_reversed bigint not null check (commission_tokens_reversed >= 0),
  ledger_entry bigint not null,
  note text not null check (char_length(note) between 5 and 300),
  actor uuid not null,
  created_at timestamptz not null default now(),
  constraint reversal_adds_up check (creator_tokens_reversed + commission_tokens_reversed = member_tokens_refunded)
);
alter table public.booking_settlement_reversals enable row level security;
revoke all on public.booking_settlement_reversals from public, anon, authenticated;
grant select on public.booking_settlement_reversals to authenticated;
create policy "reversals read participants" on public.booking_settlement_reversals for select to authenticated
  using (private.booking_participant(booking_id));
create trigger append_only before update or delete on public.booking_settlement_reversals
  for each row execute function private.accounting_append_only();

alter table public.booking_token_hold_events drop constraint booking_token_hold_events_event_check;
alter table public.booking_token_hold_events add constraint booking_token_hold_events_event_check
  check (event in ('held', 'frozen', 'unfrozen', 'released', 'settled', 'reversed'));

create function public.admin_decide_settled_dispute(p_booking uuid, p_action text, p_note text)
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
    update public.bookings set status = 'completed', updated_at = now() where id = p_booking;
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
    -- The lifecycle trigger finds the hold already settled, so it refunds nothing more.
    update public.bookings set status = 'cancelled', cancelled_by = (select auth.uid()),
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

-- Creators' pending total now nets out reversed bookings. settled_bookings counts bookings that stayed settled.
create or replace function public.my_creator_booking_earnings()
returns table (pending_tokens bigint, settled_bookings bigint)
language sql
stable
security definer
set search_path = ''
as $$
  select coalesce(sum(e.tokens - coalesce(r.creator_tokens_reversed, 0)), 0)::bigint,
         count(*) filter (where r.booking_id is null)
  from public.creator_booking_earnings e
  left join public.booking_settlement_reversals r on r.booking_id = e.booking_id
  where e.creator_id = (select auth.uid());
$$;

-- Reconciliation counts reversals: a reversed booking balances when the member got the whole hold back and the
-- reversal cancelled exactly the earnings and commission that were written.
create or replace function public.admin_booking_token_reconciliation()
returns table (booking_id uuid, hold_status text, held bigint, released bigint, creator bigint, commission bigint,
               balanced boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  with x as (
    select h.booking_id, h.status, h.tokens, h.created_at,
           coalesce((select sum(l.delta) from public.token_ledger l
                     where l.idempotency_key in ('booking_refund:' || h.booking_id, 'booking_reversal:' || h.booking_id)), 0)::bigint as back,
           (select e.tokens from public.creator_booking_earnings e where e.booking_id = h.booking_id) as earned,
           (select c.commission_tokens from public.platform_commission_entries c where c.booking_id = h.booking_id) as comm,
           (select r from public.booking_settlement_reversals r where r.booking_id = h.booking_id) as rev
    from public.booking_token_holds h
  )
  select x.booking_id, x.status, x.tokens, x.back,
         (coalesce(x.earned, 0) - coalesce((x.rev).creator_tokens_reversed, 0))::bigint,
         (coalesce(x.comm, 0) - coalesce((x.rev).commission_tokens_reversed, 0))::bigint,
         case
           when x.status = 'settled' and x.rev is not null then
             x.back = x.tokens and (x.rev).creator_tokens_reversed = x.earned
             and (x.rev).commission_tokens_reversed = x.comm
           when x.status = 'settled' then
             x.back = 0 and coalesce(x.earned, 0) + coalesce(x.comm, 0) = x.tokens
           when x.status = 'released' then x.earned is null and x.back = x.tokens
           else x.earned is null and x.back = 0
         end
  from x order by x.created_at desc limit 1000;
end;
$$;

-- ======================================================================
-- FILE: supabase/migrations/20261126170000_reconciliation_keeps_release_rules.sql
-- sha256: f8471aa61323af908e0e81bc65676ed811edd8797815177eb39a3a5e01343d6e
-- ======================================================================
-- Follow-up to 20261126160000. Append-only.
--
-- That migration's reconciliation also tightened the rules for bookings that were never reversed: a released hold
-- had to show a refund equal to the hold, and an open hold had to show none. A deleted member's refund is skipped
-- by design (booking_hold_release), so those holds would have shown as unbalanced. Only reversed bookings needed
-- new rules; every other case goes back to exactly what 20261126090000 checked.

create or replace function public.admin_booking_token_reconciliation()
returns table (booking_id uuid, hold_status text, held bigint, released bigint, creator bigint, commission bigint,
               balanced boolean)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  perform private.require_role('moderator');
  return query
  with x as (
    select h.booking_id, h.status, h.tokens, h.created_at,
           coalesce((select sum(l.delta) from public.token_ledger l
                     where l.idempotency_key in ('booking_refund:' || h.booking_id,
                                                 'booking_reversal:' || h.booking_id)), 0)::bigint as back,
           (select e.tokens from public.creator_booking_earnings e where e.booking_id = h.booking_id) as earned,
           (select c.commission_tokens from public.platform_commission_entries c where c.booking_id = h.booking_id) as comm,
           (select r from public.booking_settlement_reversals r where r.booking_id = h.booking_id) as rev
    from public.booking_token_holds h
  )
  select x.booking_id, x.status, x.tokens, x.back,
         (coalesce(x.earned, 0) - coalesce((x.rev).creator_tokens_reversed, 0))::bigint,
         (coalesce(x.comm, 0) - coalesce((x.rev).commission_tokens_reversed, 0))::bigint,
         case
           when x.status = 'settled' and x.rev is not null then
             x.back = x.tokens and (x.rev).creator_tokens_reversed = x.earned
             and (x.rev).commission_tokens_reversed = x.comm
           when x.status = 'settled' then coalesce(x.earned, 0) + coalesce(x.comm, 0) = x.tokens
           else x.earned is null
         end
  from x order by x.created_at desc limit 1000;
end;
$$;

-- ======================================================================
-- FILE: supabase/migrations/20261127100000_explicit_api_role_grants.sql
-- sha256: 66468af2f0804fd2996249c6a326408f8e8c216415bf610ff4a4f3180c76f7c8
-- ======================================================================
-- Explicit least-privilege grants for authenticated mobile clients.
-- Existing RLS policies remain enabled and continue to restrict row access.
-- No privileges are granted to anon.

-- Likes: clients create likes and read the columns used by the app.
grant select (liker_id, liked_id, is_super, message, created_at)
  on public.likes to authenticated;
grant insert (liker_id, liked_id, is_super, message)
  on public.likes to authenticated;

-- Passes: clients read their own pass records, create passes, and rewind them.
grant select (passer_id, passed_id, created_at)
  on public.passes to authenticated;
grant insert (passer_id, passed_id)
  on public.passes to authenticated;
grant delete on public.passes to authenticated;

-- Matches: created by the mutual-like trigger, never directly by clients.
-- Keep the existing column-restricted UPDATE grant for ready_a / ready_b.
grant select (id, user_a, user_b, created_at, ready_a, ready_b)
  on public.matches to authenticated;
grant delete on public.matches to authenticated;

-- Messages: clients read messages and send messages in permitted matches.
grant select (id, match_id, sender_id, body, created_at)
  on public.messages to authenticated;
grant insert (match_id, sender_id, body)
  on public.messages to authenticated;

-- Blocks: users manage their own block rows under the existing RLS policy.
grant select (blocker_id, blocked_id, created_at)
  on public.blocks to authenticated;
grant insert (blocker_id, blocked_id)
  on public.blocks to authenticated;
grant delete on public.blocks to authenticated;

-- Reports: users can submit reports and read only their own rows under RLS.
-- SELECT(id) also supports INSERT ... RETURNING id.
-- created_at is intentionally not client-writable.
grant select (id, reporter_id, created_at)
  on public.reports to authenticated;
grant insert (reporter_id, reported_id, reason, details, booking_id, review_id)
  on public.reports to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261128090000_contact_info_guard.sql
-- sha256: 81aaa6eb234acffe6abc7201401e177725aaacd900103ef9226d925e977b90ef
-- ======================================================================
-- No off-platform contact details anywhere members write text (founder rule: no number sharing, no WhatsApp or
-- usernames, no outside payments, so nobody can be scammed outside the app). Append-only.
--
-- Blocks phone numbers (10+ digits even when split by spaces, dots or dashes, and spelled-out digit runs), email and
-- UPI IDs, @usernames, links, and messaging / social / payment app names, plus common "give me your number"
-- phrasing in English, Hinglish and Hindi. Checked in the database, so a modified app or direct API calls cannot
-- skip it. Updates only re-check a text column when that column changes, so older rows never lock anyone out.
-- The Android and web apps run the same rules first to explain the problem before sending
-- (apps/web/src/contactGuard.ts; both are exercised against the same examples in their tests).

-- p_strict = false (used for job titles) skips app names and phrases, so "Engineer at Paytm" is fine.
create function private.contact_info(p_text text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text := lower(coalesce(p_text, ''));
  digits text;
begin
  if t = '' then return null; end if;
  -- Digits split by separators are joined first: "98 76-54.3210" counts as ten digits.
  digits := regexp_replace(t, '([0-9])[[:space:]().+/_-]+(?=[0-9])', '\1', 'g');
  -- Indian mobile numbers (optionally +91 / 0) and any run of 11+ digits. Dates and times stay below that.
  if digits ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)' or digits ~ '[0-9]{11,}' then return 'phone'; end if;
  if t ~ '((\m(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|ek|teen|char|paanch|panch|chhe|saat|aath|nau)\M)[[:space:],.-]*){7,}' then
    return 'phone';
  end if;
  if t ~ '[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}' then return 'email'; end if;
  if t ~ '(^|[^a-z0-9])@[a-z0-9_.]{3,}' then return 'handle'; end if;
  if t ~ '(https?://|www\.|\m[a-z0-9-]+\.(com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio)\M)' then
    return 'link';
  end if;
  if not p_strict then return null; end if;
  if t ~ ('\m(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\.me|wa\.me|insta(gram)?|insta id|ig id|snap ?chat|'
          || 'snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|paytm|phone ?pe|gpay|'
          || 'google ?pay|upi( id)?|bhim)\M') then
    return 'app';
  end if;
  if t ~ ('(\m(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|mobile|phone|contact|cell|whatsapp) ?(no|num|number|nmbr|nambar|numbr)\M'
          || '|\mnumber ?(do|dedo|de do|bhejo|send|share|please|pls|plz)\M|\mcall me (on|at)\M|\mtext me (on|at)\M'
          || '|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|इंस्टा|टेलीग्राम)') then
    return 'phrase';
  end if;
  return null;
end;
$$;
revoke execute on function private.contact_info(text, boolean) from public;

create function private.reject_contact_info()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  col text;
  t text := '';
  cols text[];
begin
  cols := case tg_table_name
    when 'messages' then array['body']
    when 'booking_messages' then array['body']
    when 'likes' then array['message']
    when 'profiles' then array['display_name', 'bio', 'prompts', 'neighbourhoods', 'favourite_places']
    when 'companion_profiles' then array['headline', 'about', 'area']
    when 'companion_services' then array['title', 'description']
    when 'bookings' then array['meeting_point', 'note']
    else array[]::text[]
  end;
  -- System messages in booking chats are written by the database itself.
  if tg_table_name = 'booking_messages' and coalesce(n->>'kind', 'text') <> 'text' then
    return new;
  end if;
  foreach col in array cols loop
    if tg_op = 'INSERT' or (n->col) is distinct from (o->col) then
      t := t || ' ' || coalesce(n->>col, '');
    end if;
  end loop;
  -- Job titles may name employers (Paytm, PhonePe, Facebook): only numbers, emails, handles and links are refused.
  if tg_table_name = 'profiles' and (tg_op = 'INSERT' or (n->'job') is distinct from (o->'job'))
     and private.contact_info(n->>'job', false) is not null then
    raise exception 'For everyone''s safety, phone numbers, emails, UPI IDs, links and usernames can''t be shared on RentMate.'
      using errcode = '23514';
  end if;
  if private.contact_info(t) is not null then
    raise exception 'For everyone''s safety, phone numbers, emails, UPI IDs, links, usernames and outside chat or payment apps can''t be shared on RentMate. Keep talking here: in-app calls and bookings keep you protected.'
      using errcode = '23514';
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_contact_info() from public;

create trigger reject_contact_info before insert or update on public.messages
  for each row execute function private.reject_contact_info();
create trigger reject_contact_info before insert or update on public.booking_messages
  for each row execute function private.reject_contact_info();
create trigger reject_contact_info before insert or update on public.likes
  for each row execute function private.reject_contact_info();
create trigger reject_contact_info before insert or update on public.profiles
  for each row execute function private.reject_contact_info();
create trigger reject_contact_info before insert or update on public.companion_profiles
  for each row execute function private.reject_contact_info();
create trigger reject_contact_info before insert or update on public.companion_services
  for each row execute function private.reject_contact_info();
create trigger reject_contact_info before insert or update on public.bookings
  for each row execute function private.reject_contact_info();

-- ======================================================================
-- FILE: supabase/migrations/20261128100000_booking_otp_release.sql
-- sha256: 8eee78584ea6d8c3cc017e6e17c3c201003f7068458a04bb56dd178dbbab221b
-- ======================================================================
-- OTP release and automatic no-show refunds for token bookings (founder rule, sandbox). Append-only.
--
-- 1. Release on OTP: when the companion enters the member's 6-digit check-in code at the meetup, the booking
--    completes and the held tokens settle to the companion's pending earnings and platform commission straight away
--    (before: they waited for a 24-hour window after the booking ended).
-- 2. No OTP, no charge: if no code is entered within the grace window after the start (default 60 minutes,
--    30 to 180), the booking is cancelled as a no-show and every held token returns to the member automatically.
--    The check-in window closes at the same moment, so the two can never overlap.
-- 3. Protection for companions: a companion who met the member but was not shown the code can open a dispute
--    (booking_dispute is allowed once the start time has passed). A disputed booking is frozen for a moderator
--    instead of being refunded. After release, either side can still dispute for 7 days and a moderator can reverse
--    the settlement (20261126160000).
-- Both rules are admin switches (defaults on). Real-money spend stays locked off (live_spend_off).

alter table public.booking_token_settings
  add column release_on_checkin boolean not null default true,
  add column no_show_refund boolean not null default true,
  add column no_show_grace_minutes int not null default 60 check (no_show_grace_minutes between 30 and 180);

alter table public.notifications drop constraint notifications_kind_check;
alter table public.notifications add constraint notifications_kind_check check (kind in (
  'booking_requested', 'booking_pending', 'booking_accepted', 'booking_rejected', 'booking_cancelled',
  'booking_completed', 'booking_disputed', 'dispute_resolved', 'review_received', 'companion_reviewed',
  'account_suspended', 'account_restored', 'appeal_decided', 'booking_checked_in', 'booking_under_review',
  'booking_no_show'));

alter table private.booking_job_runs drop constraint booking_job_runs_job_check;
alter table private.booking_job_runs add constraint booking_job_runs_job_check
  check (job in ('expire', 'settle', 'review', 'no_show'));

-- When no-show refunds are on, check-in closes at the end of the grace window (or the booking's end, if sooner).
create or replace function private.checkin_window_open(bk public.bookings)
returns boolean
language sql
stable
set search_path = ''
as $$
  select bk.status = 'accepted'
     and now() >= bk.starts_at - interval '30 minutes'
     and now() <= case when coalesce(s.no_show_refund, false)
                       then least(bk.ends_at, bk.starts_at + make_interval(mins => s.no_show_grace_minutes))
                       else bk.ends_at end
  from (select 1) one
  left join public.booking_token_settings s on s.id = 1;
$$;
revoke execute on function private.checkin_window_open(public.bookings) from public, anon, authenticated;

-- Companion only. Same checks as before; a correct code now releases the held tokens immediately.
create or replace function public.booking_check_in(p_booking uuid, p_code text)
returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
  c private.booking_checkin_codes;
  release boolean;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.companion_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.checked_in_at is not null then
    return true;
  end if;
  if not private.checkin_window_open(bk) then
    raise exception 'The check-in code can only be entered from 30 minutes before the start until the check-in window closes.'
      using errcode = 'P0001';
  end if;
  if coalesce(p_code, '') !~ '^[0-9]{6}$' then
    raise exception 'Enter the 6-digit code from the member''s app.' using errcode = '22023';
  end if;
  select * into c from private.booking_checkin_codes where booking_id = p_booking for update;
  if c.booking_id is null or c.code_hash is null then
    raise exception 'Ask the member to open their check-in code first.' using errcode = 'P0001';
  end if;
  if c.attempts >= 5 then
    raise exception 'Too many wrong codes. Ask the member for a new code.' using errcode = 'P0001';
  end if;
  if c.code_hash <> private.checkin_hash(p_booking, p_code) then
    update private.booking_checkin_codes set attempts = attempts + 1 where booking_id = p_booking;
    return false;
  end if;
  update private.booking_checkin_codes set code_hash = null, used_at = now() where booking_id = p_booking;
  update public.bookings set checked_in_at = now(), updated_at = now() where id = p_booking;
  select coalesce(s.release_on_checkin, false) into release from public.booking_token_settings s where s.id = 1;
  if release and exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking and h.status = 'held') then
    -- The lifecycle trigger settles the hold exactly once and posts the system message.
    update public.bookings set status = 'completed', completed_at = now(), updated_at = now() where id = p_booking;
    perform private.booking_log(p_booking, 'accepted', 'completed', 'Checked in with the member''s code: tokens released');
    perform private.booking_system_message(p_booking, 'Meetup checked in with the code. Tokens released to the companion.');
    perform private.notify(bk.member_id, 'booking_checked_in', 'Meetup checked in, tokens released',
      format('%s · %s', bk.service_title, bk.reference), p_booking);
    perform private.notify(bk.companion_id, 'booking_completed', 'Tokens released to your earnings',
      format('%s · %s', bk.service_title, bk.reference), p_booking);
  else
    perform private.booking_system_message(p_booking, 'Meetup check-in confirmed.');
    perform private.notify(bk.member_id, 'booking_checked_in', 'Meetup checked in',
      format('%s · %s', bk.service_title, bk.reference), p_booking);
  end if;
  return true;
end;
$$;
revoke execute on function public.booking_check_in(uuid, text) from public, anon;
grant execute on function public.booking_check_in(uuid, text) to authenticated;

-- System-wide no-show refunds (booking_jobs integration secret, run by the API every minute).
create function public.booking_jobs_no_show(p_secret text, p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.booking_token_settings;
  bk record;
  n int := 0;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into s from public.booking_token_settings where id = 1;
  if not coalesce(s.no_show_refund, false) then return 0; end if;
  for bk in
    select b.id, b.member_id, b.companion_id, b.service_title, b.reference
    from public.bookings b
    join public.booking_token_holds h on h.booking_id = b.id
    where b.status = 'accepted' and h.status = 'held' and b.checked_in_at is null
      and now() > b.starts_at + make_interval(mins => s.no_show_grace_minutes)
    order by b.starts_at
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    for update of b skip locked
  loop
    -- The lifecycle trigger returns every held token to the member (idempotent refund key).
    update public.bookings set status = 'cancelled', updated_at = now() where id = bk.id;
    perform private.booking_log(bk.id, 'accepted', 'cancelled',
      format('No check-in code within %s minutes of the start: tokens returned to the member', s.no_show_grace_minutes));
    perform private.booking_system_message(bk.id,
      'No check-in code was entered in time, so the booking was cancelled and the tokens went back to the member.');
    perform private.notify(bk.member_id, 'booking_no_show', 'Tokens returned to your wallet',
      format('%s · %s', bk.service_title, bk.reference), bk.id);
    perform private.notify(bk.companion_id, 'booking_no_show', 'Booking cancelled: no check-in',
      format('%s · %s', bk.service_title, bk.reference), bk.id);
    n := n + 1;
  end loop;
  if n > 0 then
    insert into private.booking_job_runs (job, affected) values ('no_show', n);
  end if;
  return n;
end;
$$;
revoke execute on function public.booking_jobs_no_show(text, int) from public;
grant execute on function public.booking_jobs_no_show(text, int) to anon, authenticated;

-- Admins switch the rules and tune the grace window.
create function public.admin_set_booking_release_rules(p_release_on_checkin boolean, p_no_show_refund boolean,
                                                       p_grace_minutes int)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  perform private.require_role('admin');
  if p_grace_minutes is null or p_grace_minutes not between 30 and 180 then
    raise exception 'The no-show window must be between 30 and 180 minutes.' using errcode = '22023';
  end if;
  update public.booking_token_settings
     set release_on_checkin = coalesce(p_release_on_checkin, release_on_checkin),
         no_show_refund = coalesce(p_no_show_refund, no_show_refund),
         no_show_grace_minutes = p_grace_minutes, updated_by = (select auth.uid()), updated_at = now()
   where id = 1;
  perform private.log_action('booking_release_rules_set', 'settings', 'booking_tokens',
    format('release_on_checkin=%s no_show_refund=%s grace=%s', p_release_on_checkin, p_no_show_refund, p_grace_minutes));
end;
$$;
revoke execute on function public.admin_set_booking_release_rules(boolean, boolean, int) from public, anon;
grant execute on function public.admin_set_booking_release_rules(boolean, boolean, int) to authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261128110000_no_show_respects_meetup_evidence.sql
-- sha256: 904e129df4c4d1f35076c5edf75540d64659128de767c116109a2520e7af9a7e
-- ======================================================================
-- No-show refunds respect meetup evidence (sandbox token bookings). Append-only. Fixes 20261128100000, where the
-- no-show job refunded every accepted booking without an OTP at start + grace, even when the member had confirmed
-- that the meetup happened, and before a member of a booking longer than the grace window could confirm at all
-- (booking_complete only opens once the booking has ended).
--
-- 1. booking_confirm_meetup: the member can confirm "we met" from the start time (no need to wait for the end).
--    It records the same evidence booking_complete records (booking_completion_confirmations); the settle job then
--    completes the booking after the dispute window, unless someone disputes. It never moves tokens by itself.
-- 2. booking_jobs_no_show refunds only when, under the booking's row lock, all of these still hold:
--      status accepted, hold held (frozen or disputed holds wait for a moderator), no OTP check-in,
--      no confirmation from either side, and both the grace window and the booking itself have ended.
--    A member confirmation: never refunded (the settle job completes it later).
--    A companion-only confirmation: frozen for a moderator instead of refunded (a claim, not proof).
-- 3. The OTP check-in window is unchanged (it closes at start + grace, or the end if sooner), so OTP release and the
--    no-show refund can never both apply: the refund needs the window closed and both take the booking's row lock.

create function public.booking_confirm_meetup(p_booking uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  bk public.bookings;
begin
  select * into bk from public.bookings where id = p_booking for update;
  if bk.id is null or bk.member_id is distinct from me then
    raise exception 'Booking not found.' using errcode = '42501';
  end if;
  if bk.status <> 'accepted' then
    raise exception 'Only an accepted booking can be confirmed.' using errcode = 'P0001';
  end if;
  if now() < bk.starts_at then
    raise exception 'You can confirm the meetup once it has started.' using errcode = 'P0001';
  end if;
  if not exists (select 1 from public.booking_token_holds h where h.booking_id = p_booking) then
    raise exception 'Use Complete for bookings without tokens.' using errcode = 'P0001';
  end if;
  insert into public.booking_completion_confirmations (booking_id, user_id) values (p_booking, me)
  on conflict do nothing;
  if found then
    perform private.booking_log(p_booking, 'accepted', 'accepted', 'Member confirmed the meetup happened');
    perform private.booking_system_message(p_booking,
      'The member confirmed the meetup happened. The tokens stay held and go to the companion after the review window, unless someone disputes.');
  end if;
end;
$$;
revoke execute on function public.booking_confirm_meetup(uuid) from public, anon;
grant execute on function public.booking_confirm_meetup(uuid) to authenticated;

create or replace function public.booking_jobs_no_show(p_secret text, p_limit int default 200)
returns int
language plpgsql
security definer
set search_path = ''
as $$
declare
  s public.booking_token_settings;
  bk record;
  cur public.bookings;
  member_ok boolean;
  companion_ok boolean;
  n int := 0;
  n_review int := 0;
begin
  if not private.integration_secret_ok('booking_jobs', p_secret) then
    raise exception 'Not allowed.' using errcode = '42501';
  end if;
  select * into s from public.booking_token_settings where id = 1;
  if not coalesce(s.no_show_refund, false) then return 0; end if;
  for bk in
    select b.id
    from public.bookings b
    join public.booking_token_holds h on h.booking_id = b.id
    where b.status = 'accepted' and h.status = 'held' and b.checked_in_at is null
      and now() > greatest(b.ends_at, b.starts_at + make_interval(mins => s.no_show_grace_minutes))
    order by b.starts_at
    limit least(greatest(coalesce(p_limit, 200), 1), 1000)
    for update of b skip locked
  loop
    -- Re-read under the lock with this statement's fresh snapshot: a check-in, confirmation or dispute committed
    -- after the loop's query started must win over the refund.
    select * into cur from public.bookings where id = bk.id;
    continue when cur.status <> 'accepted' or cur.checked_in_at is not null;
    continue when not exists (select 1 from public.booking_token_holds h where h.booking_id = bk.id and h.status = 'held');
    select exists (select 1 from public.booking_completion_confirmations c
                   where c.booking_id = bk.id and c.user_id = cur.member_id),
           exists (select 1 from public.booking_completion_confirmations c
                   where c.booking_id = bk.id and c.user_id = cur.companion_id)
      into member_ok, companion_ok;
    -- The member says the meetup happened: never refund. The settle job completes it after the dispute window.
    continue when member_ok;
    if companion_ok then
      perform private.booking_hold_freeze(bk.id, 'No check-in code; only the companion confirmed the meetup');
      perform private.booking_system_message(bk.id,
        'No check-in code was entered and only the companion confirmed the meetup, so a moderator will review this booking before any tokens move.');
      perform private.notify(cur.member_id, 'booking_under_review', 'Booking under review',
        format('%s · %s', cur.service_title, cur.reference), bk.id);
      perform private.notify(cur.companion_id, 'booking_under_review', 'Booking under review',
        format('%s · %s', cur.service_title, cur.reference), bk.id);
      n_review := n_review + 1;
      continue;
    end if;
    -- The lifecycle trigger returns every held token to the member (idempotent refund key).
    update public.bookings set status = 'cancelled', updated_at = now() where id = bk.id;
    perform private.booking_log(bk.id, 'accepted', 'cancelled',
      format('No check-in code or confirmation by the end of the booking (no-show window %s minutes): tokens returned to the member',
             s.no_show_grace_minutes));
    perform private.booking_system_message(bk.id,
      'No check-in code was entered and nobody confirmed the meetup, so the booking was cancelled and the tokens went back to the member.');
    perform private.notify(cur.member_id, 'booking_no_show', 'Tokens returned to your wallet',
      format('%s · %s', cur.service_title, cur.reference), bk.id);
    perform private.notify(cur.companion_id, 'booking_no_show', 'Booking cancelled: no check-in',
      format('%s · %s', cur.service_title, cur.reference), bk.id);
    n := n + 1;
  end loop;
  if n > 0 then
    insert into private.booking_job_runs (job, affected) values ('no_show', n);
  end if;
  if n_review > 0 then
    insert into private.booking_job_runs (job, affected) values ('review', n_review);
  end if;
  return n;
end;
$$;
revoke execute on function public.booking_jobs_no_show(text, int) from public;
grant execute on function public.booking_jobs_no_show(text, int) to anon, authenticated;

-- ======================================================================
-- FILE: supabase/migrations/20261128120000_contact_guard_v2.sql
-- sha256: 66ee430724b8f75b5be60b92671e2b20aad14d45624576f4916140f8a9defda3
-- ======================================================================
-- Contact-detail guard, version 2. Append-only; replaces the rules of 20261128090000 (same triggers, same tables).
-- Mirrors apps/web/src/contactGuard.ts step for step; both are tested on the same generated examples.
--
-- Closes evasions found in review: Devanagari / full-width / Arabic-Indic / Bengali digits, comma-separated
-- digits, a number split by short words ("98765 then 43210"), spelled-out emails ("abc at gmail dot com"),
-- "example dot com", and more Hindi and Hinglish asking phrases.
-- Stops false positives: "your no-show", price lists ("1500 2000 2500 3000" no longer joins into one long
-- number), dates and clock times, and an unspaced full stop after an ordinary word ("call me.In the evening").
-- Refusals now say what was found (one message per kind) and carry detail 'contact:<kind>' for the apps.

create or replace function private.contact_info(p_text text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text := lower(coalesce(p_text, ''));
  joined text;
  worded text;
  tld text := 'com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio';
  not_domains text := 'me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|'
                      || 'see|call|text|later|soon|morning|evening|night|today|tomorrow';
  ask text := 'do|dedo|de do|de|bhejo|bhej do|batao|bata do|send|share|please|pls|plz|milega|chahiye|dena';
  fin text := '(?![a-z0-9])';
begin
  if t = '' then return null; end if;
  t := translate(t, '०१२३४५६७८९０１２３４５６７８９٠١٢٣٤٥٦٧٨٩০১২৩৪৫৬৭৮৯＠．',
                    '0123456789012345678901234567890123456789@.');
  -- Dates and clock times are not phone numbers.
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])', '\1 time ', 'g');
  -- Digits split by separators are joined; digit groups split by one or two short words are joined too.
  joined := regexp_replace(t, '([0-9])[[:space:]().+/_,-]+(?=[0-9])', '\1', 'g');
  worded := regexp_replace(joined, '([0-9]{2,})[[:space:],.-]+([a-z]{1,8}[[:space:],.-]+){1,2}(?=[0-9]{2,})', '\1', 'g');
  if joined ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)'
     or worded ~ '(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)'
     or joined ~ '(\+|(^|[^0-9])00)[0-9]{9,14}'
     or joined ~ '(^|[^0-9])0[1-9][0-9]{9}([^0-9]|$)'
     or t ~ '[0-9]{11,}'
     or t ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|ek|teen|char|paanch|panch|chhe|saat|aath|nau)'
             || fin || '[[:space:],.-]*){7,}') then
    return 'phone';
  end if;
  if t ~ '[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}'
     or t ~ ('[a-z0-9._%+-]{2,}[[:space:]]*(\(at\)|\[at\]|\{at\}|[[:space:]]at[[:space:]]|[[:space:]]at the rate[[:space:]])[[:space:]]*'
             || '[a-z0-9-]{2,}[[:space:]]*(\(dot\)|\[dot\]|\{dot\}|[[:space:]]dot[[:space:]]|\.)[[:space:]]*(com|in|net|org|co|me|io)' || fin)
     or t ~ ('(^|[^a-z0-9])(at|@)[[:space:]]*(gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail)' || fin) then
    return 'email';
  end if;
  if t ~ '(^|[^a-z0-9])@[a-z0-9_.]{3,}' then return 'handle'; end if;
  if t ~ ('(https?://|www\.|(^|[^a-z0-9])(?!(' || not_domains || ')\.)[a-z0-9-]+\.(' || tld || ')' || fin
          || '|(^|[^a-z0-9])[a-z0-9-]{2,}[[:space:]]*([[:space:]]dot[[:space:]]|\(dot\)|\[dot\])[[:space:]]*(com|in|net|org|co|me|io|app)' || fin || ')') then
    return 'link';
  end if;
  if not p_strict then return null; end if;
  if t ~ ('(^|[^a-z0-9])(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\.me|wa\.me|insta(gram)?|insta id|ig id|'
          || 'snap ?chat|snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|'
          || 'paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim)' || fin) then
    return 'app';
  end if;
  if t ~ ('(^|[^a-z0-9])((mobile|phone|contact|cell|whatsapp|watsapp) ?(no(?![a-z0-9-])|num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) ?(num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) no\.? ?(' || ask || '|kya hai|hai kya|kya|\?)'
          || '|number ?(' || ask || ')' || fin || '|contact (karo|karna|kar lo|details|info)' || fin
          || '|(call|text|msg|message|ping) me (on|at)' || fin || ')'
          || '|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|इंस्टा|टेलीग्राम|ईमेल|ई-मेल') then
    return 'phrase';
  end if;
  return null;
end;
$$;
revoke execute on function private.contact_info(text, boolean) from public;

-- One message per kind (identical to CONTACT_MESSAGES in apps/web/src/contactGuard.ts).
create function private.contact_message(p_kind text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case p_kind
    when 'phone' then 'Phone numbers can''t be shared on RentMate. Keep talking here: in-app calls keep your number private.'
    when 'email' then 'Email addresses and UPI IDs can''t be shared on RentMate. Talk and pay inside the app so you stay protected.'
    when 'handle' then 'Social media usernames can''t be shared on RentMate. Keep talking here so you stay protected.'
    when 'link' then 'Links and website addresses can''t be shared on RentMate. Keep talking here so you stay protected.'
    when 'app' then 'Moving to WhatsApp, Instagram, Telegram or payment apps isn''t allowed on RentMate. Use in-app chat, calls and bookings.'
    else 'Asking for or sharing contact details isn''t allowed on RentMate. Keep talking here: in-app calls and bookings keep you protected.'
  end;
$$;
revoke execute on function private.contact_message(text) from public;

create or replace function private.reject_contact_info()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  n jsonb := to_jsonb(new);
  o jsonb := case when tg_op = 'UPDATE' then to_jsonb(old) else '{}'::jsonb end;
  col text;
  t text := '';
  cols text[];
  k text;
begin
  cols := case tg_table_name
    when 'messages' then array['body']
    when 'booking_messages' then array['body']
    when 'likes' then array['message']
    when 'profiles' then array['display_name', 'bio', 'prompts', 'neighbourhoods', 'favourite_places']
    when 'companion_profiles' then array['headline', 'about', 'area']
    when 'companion_services' then array['title', 'description']
    when 'bookings' then array['meeting_point', 'note']
    else array[]::text[]
  end;
  -- System messages in booking chats are written by the database itself.
  if tg_table_name = 'booking_messages' and coalesce(n->>'kind', 'text') <> 'text' then
    return new;
  end if;
  foreach col in array cols loop
    if tg_op = 'INSERT' or (n->col) is distinct from (o->col) then
      t := t || ' ' || coalesce(n->>col, '');
    end if;
  end loop;
  -- Job titles may name employers (Paytm, PhonePe, Facebook): only numbers, emails, handles and links are refused.
  if tg_table_name = 'profiles' and (tg_op = 'INSERT' or (n->'job') is distinct from (o->'job')) then
    k := private.contact_info(n->>'job', false);
    if k is not null then
      raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k;
    end if;
  end if;
  k := private.contact_info(t);
  if k is not null then
    raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k;
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_contact_info() from public;
