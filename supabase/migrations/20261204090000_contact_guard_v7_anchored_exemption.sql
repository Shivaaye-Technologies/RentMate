-- Contact-detail guard, version 7: the in-app exemption must end the sentence. Append-only.
-- Replaces private.contact_info (version 6, 20261203200000) and private.reject_split_contact (20261203170000).
-- apps/web/src/contactGuard.ts mirrors every step; both are tested on the same examples (CONTACT_EXAMPLES_V7).
--
-- The third independent review of 2b59341 found that version 6 decided "negative remark about the app" from a fixed
-- word list, so 20 rewordings passed, for example "direct payment through the app is way too expensive", "direct
-- payment through the app is not safe", "direct payment through the app sucks" and "direct payment through the app?
-- nope". Version 7 drops the list: after the in-app wording only a short positive tail may follow before the end of the
-- sentence unit; the payment phrase negated, or a joke, sarcasm or rejection marker, cancels the exemption.
--
--  * private.contact_info_joined(text, boolean): the rules, for text whose messages are separated by chr(30).
--  * private.contact_exempt_in_app(text): removes the exempt payment phrases of one sentence unit.
--  * private.contact_info(text, boolean): unchanged signature and callers; a member's own chr(30) becomes a space.
--  * private.reject_split_contact(): joins the sender's recent messages with chr(30) (each cleaned of it first) and
--    keeps the per-sender, per-conversation advisory lock.

create function private.contact_exempt_in_app(p_unit text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  fin text := '(?![a-z0-9])';
  phrase text := '((pay|paying) (me|you) (direct|directly)|direct (payment|deal|booking|contact))';
begin
  -- v7: the payment phrase negated, or a joke, sarcasm or rejection marker: nothing in this unit is exempt.
  if p_unit ~ ('(^|[^a-z0-9])(not|never|no|dont|don''t|do not|won''t|wont|cannot|can''t|cant|shouldn''t|nahi|mat)'
               || '( [a-z'']+){0,3} ' || phrase || fin
               || '|(^|[^a-z0-9])(lol|lmao|rofl|haha+|hehe+|jk|just kidding|kidding|yeah right|as if|nope|nah|nahi|no way|sarcasm)(?![a-z0-9])'
               || '|🙄|😂|🤣|😏|😜|😉|🤡|😒') then
    return p_unit;
  end if;
  return regexp_replace(p_unit,
    '(^|[^a-z0-9])' || phrase
    || '( (?!(but|or|and|lol|lmao|haha|jk|not|no|nahi|nah|instead|rather|because|cos|coz|though|except|so)(?![a-z'']))[a-z'']+){0,3}'
    || '( (through|thru|via|in|on|using|inside|within) (the |this )?(app|rentmate|platform)| in-app)' || fin
    || '(?=( (wallet|chat|tokens|checkout|payment|payments|booking|bookings))?'
    || '( (today|tomorrow|tonight|now|later|this week|next week))?'
    || '(( (is|are|it''s|its|it is))? (safe|secure|fine|ok|okay|easy|easier|possible|allowed|available|supported|enabled|accepted)| works( for me)?)?'
    || '(,? (please|pls|plz|only|thanks|thank you|then|too|instead))?[ \t\r\n.!?]*$)',
    ' ', 'g');
end;
$$;
revoke execute on function private.contact_exempt_in_app(text) from public, anon, authenticated;

create function private.contact_info_joined(p_text text, p_strict boolean default true)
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
  rest text;
  units text;
  part text;
  cur text;
begin
  if t = '' then return null; end if;
  t := translate(t, '०१२३४५६७८९０１２３４５６７８９٠١٢٣٤٥٦٧٨٩০১২৩৪৫৬৭৮৯＠．',
                    '0123456789012345678901234567890123456789@.');
  -- v4: invisible characters are removed, and o/i/l written between digits count as digits ("98765 432l0").
  t := regexp_replace(t, '[\u200b-\u200d\u2060\ufeff\u00ad]', '', 'g');
  t := regexp_replace(t, '(?<=[0-9])o(?=[0-9])', '0', 'g');
  t := regexp_replace(t, '(?<=[0-9])[il](?=[0-9])', '1', 'g');
  t := regexp_replace(t, '(?<=[0-9]{4})o(?![a-z0-9])', '0', 'g');
  -- Dates and clock times are not phone numbers.
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])', '\1 time ', 'g');
  -- v7: chr(30) marks message boundaries in the rolling split check; only the in-app exemption below uses them.
  units := t;
  t := replace(t, chr(30), ' ');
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
          || 'paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim|'
          -- v4: misspellings and more apps
          || 'tele ?gram|telegarm|telegrm|telgram|teligram|telegaram|tlgrm|snpchat|snapcht|snapchet|instagaram|instgram|'
          || 'whtsapp|whtsap|whatsaap|watsaap|vatsap|viber|botim)' || fin
          -- v4: shorthands only with a handle ("tg asha_r", "ig: asha.reads")
          || '|(^|[^a-z0-9])(tg|tele|snap|sc|ig|wa|insta|telegram|snapchat)[[:space:]]*[:=,-]?[[:space:]]*@?[a-z][a-z0-9]*([._][a-z0-9]+|[0-9]+)'
          -- v6: Hinglish "on WhatsApp/Telegram/Instagram/Snapchat" ("wa pe aao"); "tele pe" stays TV
          || '|(^|[^a-z0-9])(wa|tg|ig|insta|snap) (pe|par)' || fin
          -- v5: after on/pe/par/via: tg, snap, ig, wa and "the gram"; "tele" only after a contact verb ("tele" is TV)
          || '|(^|[^a-z0-9])(on|pe|par|via) (tg|snap|ig|wa|the ?gram)' || fin
          || '|(^|[^a-z0-9])(chat|talk|message|msg|text|ping|dm|add|find|contact|reach|baat)( me| karo| kar| karte| karna)? (on|pe|par|via) tele' || fin
          -- v5: "snap me" / "tg me" as a verb, but not "snap me a photo of the menu"
          || '|(^|[^a-z0-9])(snap|tg) (me|kar|karo|karna|kardo)' || fin
          || '(?! (a |an |the |this |that |some |your |ur |my )?(photo|pic|picture|selfie|image|menu|video|view|shot)s?(?![a-z0-9]))') then
    return 'app';
  end if;
  if t ~ ('(^|[^a-z0-9])((mobile|phone|contact|cell|whatsapp|watsapp) ?(no(?![a-z0-9-])|num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) ?(num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) no\.? ?(' || ask || '|kya hai|hai kya|kya|\?)'
          || '|number ?(' || ask || ')' || fin || '|contact (karo|karna|kar lo|details|info)' || fin
          || '|(call|text|msg|message|ping) me (on|at)' || fin
          -- v5: "add/follow/reach me on ..." unless it is something in the app ("follow me on the map")
          || '|(add|follow|reach) me (on|via|pe|par)' || fin
          || '(?! (the |this |that |a |an )?(in-app |in app )?(map|maps|booking|bookings|app|rentmate|platform|chat|call|video|list|calendar|location|route|way)(?![a-z0-9]))'
          -- v5: moving the chat off the platform, but not "outside the app store" or "without the app glitches"
          || '|(talk|chat|baat|continue|deal|pay|payment|book|booking|meet|contact|connect|move)( directly| direct)? '
          || '(outside|off|without|bina) (the |this |of the )?(app|platform|rentmate)' || fin
          || '(?! ?(store|stores|glitch|glitches|issue|issues|bug|bugs|update|updates|crash|crashes|problem|problems|error|errors|notification|notifications|ui|design)(?![a-z0-9]))'
          || '|(app|rentmate|platform) (ke|se) bahar' || fin
          -- v5: "personal" only with possession or a move ("my personal number", "move to personal chat")
          || '|(my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka) personal (chat|id|contact|number|no|account|dm)' || fin
          || '|(to|on|in|into|pe|par) (a |my |your )?personal (chat|dm|id)' || fin
          || '|personal (id|contact|number)' || fin || ')'
          || '|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|इंस्टा|टेलीग्राम|ईमेल|ई-मेल') then
    return 'phrase';
  end if;
  -- v6/v7: direct payment or booking, and "pay me directly", count as moving off the platform. A phrase is exempt
  -- only when in-app wording is ATTACHED to it: same clause (no punctuation between), at most three ordinary words
  -- apart (but/or/and/lol/not/instead... break it). v7: the in-app wording must also END the sentence unit: after it
  -- only an in-app noun ("wallet"), a time ("tomorrow"), a positive state ("is safe", "works for me"), a courtesy word
  -- ("please") and sentence punctuation may follow, then the end. So any other remark ("is way too expensive",
  -- "sucks", "? nope", ", sure", an emoji) cancels the exemption without a list of negative words. A sentence unit is
  -- the whole text, except that in the split check a message ending in . ! or ? is judged on its own; otherwise the
  -- next message continues it. No phrase is exempt when the app is negated anywhere ("not through the app", "skip
  -- the app"), and none in a unit that negates the payment phrase ("don't do direct payment") or carries a joke,
  -- sarcasm or rejection marker ("lol", "jk", "nope", "yeah right", "as if", 🙄 😂). Exempt phrases are removed and
  -- any remaining one is refused. apps/web/src/contactGuard.ts mirrors this; docs/CONTACT_FILTER_POLICY.md.
  rest := t;
  if t !~ ('(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)'
           || '( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin)
     and t !~ ('n''t( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin) then
    rest := '';
    cur := null;
    foreach part in array string_to_array(units, chr(30)) loop
      cur := case when cur is null then part else cur || ' ' || part end;
      if cur ~ '[.!?][ \t\r\n]*$' then
        rest := rest || ' ' || private.contact_exempt_in_app(cur);
        cur := null;
      end if;
    end loop;
    if cur is not null then rest := rest || ' ' || private.contact_exempt_in_app(cur); end if;
  end if;
  if rest ~ ('(^|[^a-z0-9])((pay|paying) (me|you) (direct|directly|outside)|direct (payment|deal|booking|contact))' || fin) then
    return 'phrase';
  end if;
  return null;
end;
$$;
revoke execute on function private.contact_info_joined(text, boolean) from public, anon, authenticated;

-- The entry point for single texts (messages, profiles, job titles): a member's own chr(30) is just a space.
create or replace function private.contact_info(p_text text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return private.contact_info_joined(replace(coalesce(p_text, ''), chr(30), ' '), p_strict);
end;
$$;
revoke execute on function private.contact_info(text, boolean) from public;

-- The rolling split check (20261203170000), unchanged except that each message is cleaned of chr(30) and the messages
-- are joined with it, so an exemption is judged per sentence. The per-sender, per-conversation lock is kept.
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
    -- One sender's sends in one conversation are checked one at a time: a second message sent at the same moment
    -- waits here until the first commits, then sees it. Held until the end of the transaction; other senders and
    -- other conversations are never blocked.
    perform pg_advisory_xact_lock(hashtextextended('split:' || new.booking_id::text || ':' || me::text, 0));
    select string_agg(replace(x.body, chr(30), ' '), chr(30) order by x.created_at) into prior from (
      select m.body, m.created_at from public.booking_messages m
      where m.booking_id = new.booking_id and m.sender_id = me and m.kind = 'text'
        and m.created_at > now() - interval '15 minutes'
      order by m.created_at desc limit 5) x;
  elsif tg_table_name = 'messages' then
    perform pg_advisory_xact_lock(hashtextextended('split:' || new.match_id::text || ':' || me::text, 0));
    select string_agg(replace(x.body, chr(30), ' '), chr(30) order by x.created_at) into prior from (
      select m.body, m.created_at from public.messages m
      where m.match_id = new.match_id and m.sender_id = me
        and m.created_at > now() - interval '15 minutes'
      order by m.created_at desc limit 5) x;
  else
    return new;
  end if;
  if prior is null then return new; end if;
  k := private.contact_info_joined(prior || chr(30) || replace(coalesce(new.body, ''), chr(30), ' '));
  -- Refuse only when the new message completes it (earlier messages each passed on their own).
  if k is not null and private.contact_info_joined(prior) is null then
    raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
      hint = 'Contact details split across messages are not allowed either.';
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_split_contact() from public, anon, authenticated;
