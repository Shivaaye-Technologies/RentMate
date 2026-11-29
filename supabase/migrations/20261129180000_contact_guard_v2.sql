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
