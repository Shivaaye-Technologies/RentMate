-- Atomically claim a push endpoint for the currently authenticated account.
-- The caller never supplies a user_id; auth.uid() is the sole ownership source.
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
      or       or p_token !~ ('^(ExponentPushToken|ExpoPushToken)' || chr(91) || '[A-Za-z0-9+/_=-]+' || chr(93) || '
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
)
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
