-- Per-check verification progress for the member's own Verification screen. my_verification_status() only says
-- verified or not; the screen also needs to say "pending", "failed — try again" or "expired" for the selfie and
-- government-ID checks, which the vendor webhook records in private.user_verifications. Returns only the member's own
-- states and the time they last changed: never the provider reference, ID digits, gender or adult flag.
create function public.my_verification_progress()
returns table (kind text, state text, updated_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  with me as (select (select auth.uid()) as u)
  select k.kind,
         case
           when private.is_verified(me.u, k.kind) then 'verified'
           when k.kind in ('phone', 'email') then 'not_started'
           when v.status is null then 'not_started'
           when v.status = 'verified' then 'expired' -- verified once, but no longer counts
           else v.status
         end,
         v.updated_at
  from me
  cross join (values ('phone'), ('email'), ('selfie'), ('government_id')) as k(kind)
  left join private.user_verifications v on v.user_id = me.u and v.kind = k.kind
  where me.u is not null;
$$;
revoke execute on function public.my_verification_progress() from public, anon;
grant execute on function public.my_verification_progress() to authenticated;
