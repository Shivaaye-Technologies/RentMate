-- Rollback for 20261203170000_contact_guard_v4_serialize.sql. Run only with explicit approval.
-- Restores private.reject_split_contact exactly as 20261203150000 defined it (without the per-sender lock).
begin;
create or replace function private.reject_split_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  prior text;
  k text;
begin
  if me is null then return new; end if;
  if tg_table_name = 'booking_messages' then
    if coalesce(new.kind, 'text') <> 'text' then return new; end if;
    select string_agg(x.body, ' ' order by x.created_at) into prior from (
      select m.body, m.created_at from public.booking_messages m
      where m.booking_id = new.booking_id and m.sender_id = me and m.kind = 'text'
        and m.created_at > now() - interval '15 minutes'
      order by m.created_at desc limit 5) x;
  elsif tg_table_name = 'messages' then
    select string_agg(x.body, ' ' order by x.created_at) into prior from (
      select m.body, m.created_at from public.messages m
      where m.match_id = new.match_id and m.sender_id = me
        and m.created_at > now() - interval '15 minutes'
      order by m.created_at desc limit 5) x;
  else
    return new;
  end if;
  if prior is null then return new; end if;
  k := private.contact_info(prior || ' ' || new.body);
  -- Refuse only when the new message completes it (earlier messages each passed on their own).
  if k is not null and private.contact_info(prior) is null then
    raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
      hint = 'Contact details split across messages are not allowed either.';
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_split_contact() from public, anon, authenticated;
commit;
