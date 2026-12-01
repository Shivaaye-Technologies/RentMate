-- Push delivery registration foundation.
-- Device/browser permissions remain user-controlled. This migration stores only
-- the current endpoint for the signed-in owner; it does not send notifications.

create table public.push_devices (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users(id) on delete cascade,
  platform text not null check (platform in ('android', 'web')),
  token text,
  subscription jsonb,
  enabled boolean not null default true,
  last_seen_at timestamptz not null default now(),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint push_device_payload_valid check (
    (platform = 'android'
      and token is not null
      and char_length(token) between 20 and 512
      and subscription is null)
    or
    (platform = 'web'
      and token is null
      and jsonb_typeof(subscription) = 'object'
      and jsonb_typeof(subscription->'endpoint') = 'string'
      and char_length(subscription->>'endpoint') between 20 and 2048
      and jsonb_typeof(subscription->'keys') = 'object'
      and jsonb_typeof(subscription->'keys'->'p256dh') = 'string'
      and jsonb_typeof(subscription->'keys'->'auth') = 'string')
  )
);

create unique index push_devices_android_token_uidx
  on public.push_devices (token) where platform = 'android';
create unique index push_devices_web_endpoint_uidx
  on public.push_devices ((subscription->>'endpoint')) where platform = 'web';
create index push_devices_user_enabled_idx
  on public.push_devices (user_id, enabled, last_seen_at desc);

alter table public.push_devices enable row level security;
revoke all on public.push_devices from anon, authenticated;
grant select, insert, update, delete on public.push_devices to authenticated;

create policy "push devices owner read"
  on public.push_devices for select to authenticated
  using (user_id = (select auth.uid()));
create policy "push devices owner insert"
  on public.push_devices for insert to authenticated
  with check (user_id = (select auth.uid()));
create policy "push devices owner update"
  on public.push_devices for update to authenticated
  using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));
create policy "push devices owner delete"
  on public.push_devices for delete to authenticated
  using (user_id = (select auth.uid()));

-- Expand category preferences without changing existing user choices.
create or replace function private.valid_notify_prefs(p jsonb)
returns boolean
language sql
immutable
set search_path = ''
as $$
  select jsonb_typeof(p) = 'object'
     and not exists (
       select 1 from jsonb_each(p) e(k, v)
       where k not in (
         'likes', 'matches', 'messages', 'bookings', 'booking_reminders',
         'calls', 'nearby', 'system'
       ) or jsonb_typeof(v) <> 'boolean'
     );
$$;

revoke execute on function private.valid_notify_prefs(jsonb) from public;
grant execute on function private.valid_notify_prefs(jsonb) to authenticated;

alter table public.profiles
  alter column notify_prefs set default
    '{"likes":true,"matches":true,"messages":true,"bookings":true,"booking_reminders":true,"calls":true,"nearby":false,"system":true}'::jsonb;
