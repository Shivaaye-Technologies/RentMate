-- Contact-detail guard, version 3. Append-only; replaces only private.contact_info from 20261129180000 (staging
-- alias 20261128120000). Triggers, private.contact_message and private.reject_contact_info are unchanged.
-- Mirrors apps/web/src/contactGuard.ts step for step; both are tested on the same examples.
--
-- Stops false positives found in review of version 2:
--   * "Meet me at Starbucks. In 10 minutes" was read as a spelled-out email: a plain full stop now counts as the
--     dot only when the TLD follows it directly ("gmail.com").
--   * "Software engineer at Yahoo" (job titles) and "I interned at Outlook" (chat) were read as emails: "at <mail
--     provider>" now needs @, a username-like word before it (digits, "_" or an inner dot) or a mail/id word.
--   * "Packages 750, 900, 1200 tokens" and "from 750 to 900 for 1200" were joined into a mobile number: a comma
--     followed by a space, or one or two words, now join only groups of four or more digits.
--   * "the dot in the photo" and "polka dot co-ord" were read as links: the bare word "dot" now counts only before
--     com, net or org and not after an ordinary word; "(dot)" and "[dot]" still count before every listed TLD.
-- Every version 1 and version 2 example keeps its result (supabase/tests/contact_guard_v2.sql still passes).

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
  providers text := 'gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail';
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
  -- Digits split by separators are joined. A comma followed by a space joins only groups of four or more digits,
  -- so "750, 900, 1200" stays a price list while "98765, 43210" is still one number.
  joined := regexp_replace(t, '([0-9]{4,})[[:space:]]*,[[:space:]]*(?=[0-9]{4,})', '\1', 'g');
  joined := regexp_replace(joined, '([0-9])([[:space:]().+/_-]+|,)(?=[0-9])', '\1', 'g');
  -- Groups of four or more digits split by one or two short words are joined too ("98765 then 43210").
  worded := regexp_replace(joined, '([0-9]{4,})[[:space:],.-]+([a-z]{1,8}[[:space:],.-]+){1,2}(?=[0-9]{4,})', '\1', 'g');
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
             || '[a-z0-9-]{2,}([[:space:]]*(\(dot\)|\[dot\]|\{dot\}|[[:space:]]dot[[:space:]])[[:space:]]*|\.)(com|in|net|org|co|me|io)' || fin)
     or t ~ ('(^|[^a-z0-9])@[[:space:]]*(' || providers || ')' || fin
             || '|(^|[^a-z0-9._%+-])[a-z][a-z0-9_%+-]*([0-9_]|\.[a-z])[a-z0-9._%+-]*[[:space:]]+at[[:space:]]+(' || providers || ')' || fin
             || '|(^|[^a-z0-9])(e-?mail|mail|id)([[:space:]]+(me|it|us))?[[:space:]]+(at|on|pe)[[:space:]]+(' || providers || ')' || fin) then
    return 'email';
  end if;
  if t ~ '(^|[^a-z0-9])@[a-z0-9_.]{3,}' then return 'handle'; end if;
  if t ~ ('(https?://|www\.|(^|[^a-z0-9])(?!(' || not_domains || ')\.)[a-z0-9-]+\.(' || tld || ')' || fin
          || '|(^|[^a-z0-9])[a-z0-9-]{2,}[[:space:]]*(\(dot\)|\[dot\])[[:space:]]*(com|in|net|org|co|me|io|app)' || fin
          || '|(^|[^a-z0-9])(?!(' || not_domains || '|an|polka)[[:space:]])[a-z0-9-]{2,}[[:space:]]+dot[[:space:]]+(com|net|org)' || fin || ')') then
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
