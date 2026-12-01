-- Rollback for 20261201130000_push_device_generation.sql. NOT a migration. Run by hand only after review.
--
-- SECURITY DOWNGRADE. This rollback re-enables direct INSERT and UPDATE on public.push_devices for every
-- authenticated user (the grant plus the two owner policies), which 20261201130000 removed so that devices can only be
-- registered through public.register_push_device. Do NOT apply it to any database without a separate security review
-- and explicit approval, even to undo a bad apply.
--
-- Restores the 20261130120000 registration function (no generation counter) and the direct grants and owner policies
-- from 20261130100000, and removes the stale-receipt cleanup function, the generation column and the worker group
-- role. Device rows are kept; only their registration_generation values are lost.

drop function if exists private.disable_push_device_if_current(uuid, uuid, text, text, bigint);

-- Verbatim from 20261130120000_push_device_account_switch.sql, lines 3-72.
create or replace function public.register_push_device(
  p_platform text,
  p_token text default null,
  p_subscription jsonb default null
)
returns void
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_user_id uuid := auth.uid();
begin
  if v_user_id is null then
    raise exception 'Authentication required' using errcode = '28000';
  end if;

  if p_platform = 'android' then
    if p_token is null
      or char_length(p_token) not between 20 and 512
      or p_token !~ ('^(ExponentPushToken|ExpoPushToken)' || chr(91) || '[A-Za-z0-9+/_=-]+' || chr(93) || '$')
      or p_subscription is not null then
      raise exception 'Invalid Android push device' using errcode = '22023';
    end if;

    insert into public.push_devices (
      user_id, platform, token, subscription, enabled, last_seen_at, updated_at
    ) values (
      v_user_id, 'android', p_token, null, true, now(), now()
    )
    on conflict (token) where platform = 'android'
    do update set
      user_id = excluded.user_id,
      enabled = true,
      last_seen_at = now(),
      updated_at = now();
  elsif p_platform = 'web' then
    if p_token is not null
      or jsonb_typeof(p_subscription) is distinct from 'object'
      or jsonb_typeof(p_subscription->'endpoint') is distinct from 'string'
      or char_length(coalesce(p_subscription->>'endpoint', '')) not between 20 and 2048
      or (p_subscription->>'endpoint') !~ '^https://'
      or jsonb_typeof(p_subscription->'keys') is distinct from 'object'
      or jsonb_typeof(p_subscription->'keys'->'p256dh') is distinct from 'string'
      or char_length(coalesce(p_subscription->'keys'->>'p256dh', '')) not between 20 and 256
      or jsonb_typeof(p_subscription->'keys'->'auth') is distinct from 'string'
      or char_length(coalesce(p_subscription->'keys'->>'auth', '')) not between 10 and 128 then
      raise exception 'Invalid web push device' using errcode = '22023';
    end if;

    insert into public.push_devices (
      user_id, platform, token, subscription, enabled, last_seen_at, updated_at
    ) values (
      v_user_id, 'web', null, p_subscription, true, now(), now()
    )
    on conflict ((subscription->>'endpoint')) where platform = 'web'
    do update set
      user_id = excluded.user_id,
      subscription = excluded.subscription,
      enabled = true,
      last_seen_at = now(),
      updated_at = now();
  else
    raise exception 'Unsupported push platform' using errcode = '22023';
  end if;
end;
$$;

revoke all on function public.register_push_device(text, text, jsonb) from public, anon;
grant execute on function public.register_push_device(text, text, jsonb) to authenticated;

alter table public.push_devices drop column if exists registration_generation;

-- SECURITY DOWNGRADE (see the header): direct writes by authenticated users are possible again from here on.
grant insert, update on public.push_devices to authenticated;
drop policy if exists "push devices owner insert" on public.push_devices;
drop policy if exists "push devices owner update" on public.push_devices;
-- Verbatim from 20261130100000_push_device_registry.sql, lines 46-52.
create policy "push devices owner insert"
  on public.push_devices for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "push devices owner update"
  on public.push_devices for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

-- The group role is cluster-wide. Drop it only when no login role has been made a member of it; otherwise leave it
-- (it no longer holds any privilege here) and say so, so a provisioned worker login is never broken silently.
-- Every statement that names the role runs only after checking it exists: if the role is already gone, an unguarded
-- REVOKE would fail with "role does not exist" and abort the rest of this rollback.
do $$
begin
  if exists (select 1 from pg_catalog.pg_roles where rolname = 'rentmate_push_worker') then
    revoke usage on schema private from rentmate_push_worker;
    if exists (
      select 1 from pg_catalog.pg_auth_members m
      join pg_catalog.pg_roles r on r.oid = m.roleid
      where r.rolname = 'rentmate_push_worker'
    ) then
      raise notice 'rentmate_push_worker still has members; left in place without privileges.';
    else
      drop role rentmate_push_worker;
    end if;
  end if;
end;
$$;
