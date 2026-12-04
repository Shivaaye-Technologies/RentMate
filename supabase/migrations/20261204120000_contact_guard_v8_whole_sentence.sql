-- Contact-detail guard, version 8: the whole sentence decides the in-app exemption. Append-only.
-- Replaces private.contact_info_joined, private.contact_info and private.reject_split_contact (20261204090000) and
-- drops private.contact_exempt_in_app (v7 only). apps/web/src/contactGuard.ts mirrors every step with the same regular
-- expressions; both are tested on the same examples (CONTACT_EXAMPLES .. _V8) and through the real chat triggers.
--
-- The fourth independent review of f13a885 found:
--  * repeated whitespace, tabs and line breaks defeated every phrase rule ("pay me  directly", "pay me\ndirectly");
--  * negative wording BEFORE the phrase kept the exemption ("I hate direct payment through the app");
--  * sentence punctuation split a remark off in the split check ("direct payment through the app." then "sucks");
--  * natural in-app questions were refused ("Can I pay you directly via the RentMate app?").
-- Version 8:
--  * folds compatibility forms and accents (NFKD, combining marks removed, NFKC), turns any run of whitespace into
--    one space, and also reads the text with separators between letters as spaces ("direct-payment");
--  * accepts "direct payment", "pay me directly" and the like (also written together or in the plural) only when the
--    whole sentence unit is an in-app payment sentence built from short lists of allowed words
--    (private.contact_exempt_unit); anything else in the unit, before or after the phrase, means no exemption;
--  * in the split check, a unit is all of the sender's consecutive messages until someone else replies (chr(31)
--    joins one turn, chr(30) separates turns); punctuation no longer separates messages;
--  * keeps the per-sender, per-conversation advisory lock, the unforgeable separators (cleaned from every body) and
--    every phone, email, handle, link, app and phrase rule unchanged.

create function private.contact_exempt_unit(p_unit text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  -- [greeting] [lead-in] PHRASE [up to 3 words] IN-APP [noun] [time] [state] [courtesy] [. ! ?] [emoji] [follow-up],
  -- matched from the start to the end of the unit. Same expression as EXEMPT_UNIT_SOURCE in contactGuard.ts.
  return coalesce(p_unit, '') ~ (
    '^((hi|hello|hey|ok|okay|sure|yes|yeah|yep|haan|ji|great|cool|thanks|thank you|namaste|no problem|alright|all r'
    || 'ight|sir|ma''am|madam|dear|good morning|good afternoon|good evening)[,.!]* ){0,4}((can''t wait for|cant wait for'
    || '|looking forward to|don''t mind|dont mind|do not mind|wouldn''t mind|would like|can|could|will|would|should|shal'
    || 'l|may|do|does|did|is|are|am|i|we|you|u|it|i''d|i''ll|we''d|we''ll|i''m|we''re|please|pls|plz|kindly|just|also|then|s'
    || 'o|prefer|want|wanted|need|have|to|accept|take|make|get|use|try|book|request|a|an|the|my|your|our|this|that|hap'
    || 'py|fine|with|go|for|let|let''s|lets|me|us|like|kya|hum|main|aap|how|when|where|there|any|way|option|possible|al'
    || 'lowed|if|accepting|taking|making|doing) ){0,8}((pay|paying) ?(me|you) ?(direct|directly)|direct ?(payments?|de'
    || 'als?|bookings?|contact))( (?!(but|or|and|lol|lmao|haha|jk|not|no|nahi|nah|instead|rather|because|cos|coz|thoug'
    || 'h|except|so)(?![a-z'']))[a-z'']+){0,3}( (through|thru|via|in|on|using|inside|within|with) (the |this |our )?(ren'
    || 'tmate''s|rentmate|app''s|app|platform''s|platform)( app| platform)?| in-app| (the )?(rentmate|app) (se|mein|me|pa'
    || 'r|pe))(?![a-z0-9])( (token wallet|wallet|chat|tokens|checkout|payment|payments|booking|bookings|feature|option'
    || '|system))?( (today|tomorrow|tonight|now|later|this week|next week|this weekend|on (the )?(weekend|weekends|mon'
    || 'day|tuesday|wednesday|thursday|friday|saturday|sunday)|for (today|tomorrow|tonight|the weekend|monday|tuesday|'
    || 'wednesday|thursday|friday|saturday|sunday)( (morning|afternoon|evening|night))?))?((( (is|are|it''s|its|it is|w'
    || 'ill be|would be))?( (really|fully|completely|totally|quite|very))? (safe|secure|fine|ok|okay|easy|easier|possi'
    || 'ble|allowed|available|supported|enabled|accepted|better|good)( enough)?)| (works|work)( for (me|you|us))?|( hi'
    || ')? (karna|karo|karenge|kar sakte hain|kar sakti hoon|kar sakta hoon|ho sakta hai|ho sakti hai|chalega|theek ha'
    || 'i|thik hai)( kya)?)?(,? (please|pls|plz|only|thanks|thank you|then|too|instead|right|na|ji|sir|ma''am))?[.!?]*('
    || ' ?(🙂|😊|👍|🙏|😀|😃|✅))*[.!?]*( (thanks|thank you|ok|okay|great|cool|bye|see you( soon| then| there| tomorrow| at ('
    || 'time|[0-9]{1,2}( ?(am|pm))?))?)[.!?]*( ?(🙂|😊|👍|🙏|😀|😃|✅))*)*$');
end;
$$;
revoke execute on function private.contact_exempt_unit(text) from public, anon, authenticated;

create function private.contact_rules(p_units text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text;
  joined text;
  worded text;
  tld text := 'com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio';
  not_domains text := 'me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|'
                      || 'see|call|text|later|soon|morning|evening|night|today|tomorrow';
  providers text := 'gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail';
  ask text := 'do|dedo|de do|de|bhejo|bhej do|batao|bata do|send|share|please|pls|plz|milega|chahiye|dena';
  fin text := '(?![a-z0-9])';
  rest text;
  part text;
  turn text;
  unit text;
  exempt boolean;
  opened boolean;
  direct text := '(^|[^a-z0-9])((pay|paying) ?(me|you) ?(direct|directly|outside)|direct ?(payments?|deals?|bookings?|contact))(?![a-z0-9])';
  courtesy text := '^((thanks|thank you|ok|okay|great|cool|bye|please|pls|plz|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)[,.!?]*( ?(🙂|😊|👍|🙏|😀|😃|✅))*[,.!?]* ?)+$';
begin
  -- p_units is normalised text in which chr(30) separates turns and chr(31) joins messages of one turn.
  t := regexp_replace(translate(coalesce(p_units, ''), chr(30) || chr(31), '  '), ' {2,}', ' ', 'g');
  if btrim(t, ' ') = '' then return null; end if;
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
  -- v8: per turn (chr(30)), messages (chr(31)) form sentence units. A message joins the unit before it when that
  -- unit contains the payment phrase (what follows an in-app payment message is read with it, punctuation or not), or
  -- when the payment phrase is split across the two ("Can I pay you" then "directly in the app?"). A unit is exempt
  -- only when its text up to the message that completes the payment phrase is an in-app payment sentence
  -- (private.contact_exempt_unit) and each later message is another such sentence or courtesy only, so "direct
  -- payment through the app." then "is way too expensive" is refused. Earlier messages of the turn are judged on their
  -- own. A negation of the app anywhere still cancels every exemption. apps/web/src/contactGuard.ts (exemptTurn) is
  -- the same procedure.
  rest := t;
  if t !~ ('(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)'
           || '( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin)
     and t !~ ('n''t( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin) then
    rest := '';
    foreach turn in array string_to_array(coalesce(p_units, ''), chr(30)) loop
      unit := null;
      exempt := false;
      foreach part in array string_to_array(turn, chr(31)) loop
        part := btrim(regexp_replace(part, ' {2,}', ' ', 'g'), ' ');
        opened := unit is not null and unit ~ direct;
        if unit is not null and (opened or (part !~ direct and (unit || ' ' || part) ~ direct)) then
          unit := unit || ' ' || part;
          if opened then
            exempt := exempt and (private.contact_exempt_unit(part) or part ~ courtesy);
          else
            exempt := private.contact_exempt_unit(unit);
          end if;
        else
          if unit is not null then rest := rest || ' ' || case when exempt then ' ' else unit end; end if;
          unit := part;
          exempt := private.contact_exempt_unit(part);
        end if;
      end loop;
      if unit is not null then rest := rest || ' ' || case when exempt then ' ' else unit end; end if;
    end loop;
  end if;
  if rest ~ direct then
    return 'phrase';
  end if;
  return null;
end;
$$;
revoke execute on function private.contact_rules(text, boolean) from public, anon, authenticated;

create or replace function private.contact_info_joined(p_text text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text;
  k text;
  spaced text;
begin
  -- v8: compatibility forms (full-width letters, ligatures) and accents are folded: "ｄírect" reads "direct".
  t := lower(normalize(regexp_replace(normalize(coalesce(p_text, ''), NFKD), '[̀-ͯ]', '', 'g'), NFKC));
  if t = '' then return null; end if;
  t := translate(t, '०१२३४५६७८९０１２３４５６７８９٠١٢٣٤٥٦٧٨٩০১২৩৪৫৬৭৮৯＠．',
                    '0123456789012345678901234567890123456789@.');
  t := regexp_replace(t, '[​-‍⁠﻿­]', '', 'g');
  -- v8: repeated whitespace, tabs and line breaks are one space (chr(30) and chr(31) are not whitespace).
  t := regexp_replace(t, '[\t\n\v\f\r    -     　]+', ' ', 'g');
  t := regexp_replace(t, '(?<=[0-9])o(?=[0-9])', '0', 'g');
  t := regexp_replace(t, '(?<=[0-9])[il](?=[0-9])', '1', 'g');
  t := regexp_replace(t, '(?<=[0-9]{4})o(?![a-z0-9])', '0', 'g');
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])', '\1 time ', 'g');
  k := private.contact_rules(t, p_strict);
  if k is not null then return k; end if;
  -- v8: the same rules on the reading with separators between letters as spaces; either reading is enough.
  spaced := regexp_replace(t, '([a-z])[-_|/\\·•]+(?=[a-z])', '\1 ', 'g');
  if spaced = t then return null; end if;
  return private.contact_rules(spaced, p_strict);
end;
$$;
revoke execute on function private.contact_info_joined(text, boolean) from public, anon, authenticated;

-- The entry point for single texts (messages, profiles, job titles): a member's own chr(30) or chr(31) is a space.
create or replace function private.contact_info(p_text text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
begin
  return private.contact_info_joined(translate(coalesce(p_text, ''), chr(30) || chr(31), '  '), p_strict);
end;
$$;
revoke execute on function private.contact_info(text, boolean) from public;

-- The rolling split check: the sender's last 5 text messages from the last 15 minutes, each cleaned of chr(30) and
-- chr(31), joined in order with chr(31) inside one turn and chr(30) where someone else's text message came in between
-- (later than the previous message, at or before this one). The per-sender, per-conversation lock is kept.
create or replace function private.reject_split_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  prior text;
  last_at timestamptz;
  replied boolean;
  k text;
begin
  if me is null then return new; end if;
  if tg_table_name = 'booking_messages' then
    if coalesce(new.kind, 'text') <> 'text' then return new; end if;
    -- One sender's sends in one conversation are checked one at a time: a second message sent at the same moment
    -- waits here until the first commits, then sees it. Held until the end of the transaction; other senders and
    -- other conversations are never blocked.
    perform pg_advisory_xact_lock(hashtextextended('split:' || new.booking_id::text || ':' || me::text, 0));
    select string_agg(
             case when x.prev_at is null then ''
                  when exists (select 1 from public.booking_messages r
                               where r.booking_id = new.booking_id and r.kind = 'text'
                                 and r.sender_id is distinct from me
                                 and r.created_at > x.prev_at and r.created_at <= x.created_at) then chr(30)
                  else chr(31) end
             || translate(x.body, chr(30) || chr(31), '  '), '' order by x.created_at),
           max(x.created_at)
      into prior, last_at
      from (select y.body, y.created_at, lag(y.created_at) over (order by y.created_at) prev_at from (
              select m.body, m.created_at from public.booking_messages m
              where m.booking_id = new.booking_id and m.sender_id = me and m.kind = 'text'
                and m.created_at > now() - interval '15 minutes'
              order by m.created_at desc limit 5) y) x;
    if prior is null then return new; end if;
    replied := exists (select 1 from public.booking_messages r
                       where r.booking_id = new.booking_id and r.kind = 'text' and r.sender_id is distinct from me
                         and r.created_at > last_at and r.created_at <= now());
  elsif tg_table_name = 'messages' then
    perform pg_advisory_xact_lock(hashtextextended('split:' || new.match_id::text || ':' || me::text, 0));
    select string_agg(
             case when x.prev_at is null then ''
                  when exists (select 1 from public.messages r
                               where r.match_id = new.match_id and r.sender_id <> me
                                 and r.created_at > x.prev_at and r.created_at <= x.created_at) then chr(30)
                  else chr(31) end
             || translate(x.body, chr(30) || chr(31), '  '), '' order by x.created_at),
           max(x.created_at)
      into prior, last_at
      from (select y.body, y.created_at, lag(y.created_at) over (order by y.created_at) prev_at from (
              select m.body, m.created_at from public.messages m
              where m.match_id = new.match_id and m.sender_id = me
                and m.created_at > now() - interval '15 minutes'
              order by m.created_at desc limit 5) y) x;
    if prior is null then return new; end if;
    replied := exists (select 1 from public.messages r
                       where r.match_id = new.match_id and r.sender_id <> me
                         and r.created_at > last_at and r.created_at <= now());
  else
    return new;
  end if;
  k := private.contact_info_joined(prior || case when replied then chr(30) else chr(31) end
                                   || translate(coalesce(new.body, ''), chr(30) || chr(31), '  '));
  -- Refuse only when the new message completes it (earlier messages each passed on their own).
  if k is not null and private.contact_info_joined(prior) is null then
    raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
      hint = 'Contact details split across messages are not allowed either.';
  end if;
  return new;
end;
$$;
revoke execute on function private.reject_split_contact() from public, anon, authenticated;

drop function private.contact_exempt_in_app(text);
