-- Retire all demo-mode access. Keep historical migrations and demo rows intact,
-- but prevent any account from seeing, liking, matching or receiving replies from them.
begin;

-- Tester grants are revoked first; the constraint prevents accidental re-enablement.
update public.profiles set is_tester = false where is_tester;
alter table public.profiles
  add constraint profiles_no_demo_testers check (is_tester = false);

-- Stop simulated social activity in the real likes/messages tables.
drop trigger if exists likes_demo_like_back on public.likes;
drop trigger if exists messages_demo_auto_reply on public.messages;
drop function if exists private.demo_like_back();
drop function if exists private.demo_auto_reply();

-- Remove public entry points before their private implementations.
drop function if exists public.demo_mode_profiles(integer);
drop function if exists private.demo_mode_profiles(integer);
drop function if exists public.demo_profile_ids();
drop function if exists private.demo_profile_ids();

comment on column public.profiles.is_demo is
  'Retired demo data marker. Demo profiles are never exposed to application users.';
comment on column public.profiles.is_tester is
  'Retired demo tester flag. Constraint prevents granting demo-profile access.';

commit;
