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
