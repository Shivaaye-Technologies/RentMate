-- Contact-detail guard, version 9: one normalisation, group-aware phone numbers, fee avoidance, and one authoritative
-- message order per conversation. Append-only. Replaces private.contact_rules, private.contact_info_joined and
-- private.reject_split_contact (20261204120000) and adds private.contact_normalise and private.contact_has_phone.
-- apps/web/src/contactGuard.ts mirrors every step with the same regular expressions (website and Android share it);
-- both are tested on the same examples (CONTACT_EXAMPLES .. _V9) and through the real chat triggers.
--
-- The fifth independent review of c116128 found:
--  * H1: a mobile number next to any stray digit passed ("at 7 9876543210", "9876543210 5", "1-9876543210");
--  * H2: invisible characters (bidi marks, format controls, fillers, U+001C) between digits or letters hid them;
--  * H3: a message's created_at was its transaction's start, but the split check's lock was taken later, so two
--    messages sent at once could be stored in the opposite order to the one checked ("98765 | 43210" both sent), and
--    once the stored messages already read as a contact detail the split check switched itself off;
--  * fee avoidance, cancel-for-cash and "settle outside" were not covered; "d1rect", "paymnt", "p a y", Cyrillic
--    look-alikes and words split across messages passed; three short filler messages split a phone number.
-- Version 9:
--  * private.contact_normalise removes every character that renders as nothing (format controls, bidi marks, Hangul
--    and Braille fillers, variation selectors, tag characters, C0/C1 controls except the two split separators), maps
--    Cyrillic and Greek look-alikes and eight more Indian digit scripts; the stored message is never changed;
--  * phone numbers are read as digit groups: a number may start and end at any group boundary; digit-only messages of
--    a split check are also read together, whatever was sent between them;
--  * misspelt "direct"/"payment", paying in cash or in person, fee avoidance, cancel-for-cash and settling outside the
--    platform are refused; runs of single letters ("p a y") and, within one turn, words split across messages are read
--    joined;
--  * the split check takes one lock per conversation (both participants), and the trigger then sets created_at to the
--    clock time, later than every stored message of the conversation. The lock is held until commit, so the stored
--    order is exactly the order in which messages were checked;
--  * every run of recent messages ending with the new one is checked, so earlier messages that already read as a
--    contact detail never switch the check off.

create function private.contact_normalise(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text;
begin
  -- Compatibility forms (full-width letters, ligatures) and accents are folded: "ｄírect" reads "direct".
  t := lower(normalize(regexp_replace(normalize(coalesce(p_text, ''), NFKD), '[\u0300-\u036f]', '', 'g'), NFKC));
  -- Every Unicode decimal digit and the Unicode 16 outlined letters and digits as ASCII; Cyrillic and Greek look-alikes,
  -- full-width @ and dot (DIGIT_FROM/CONFUSABLE_FROM in contactGuard.ts, the same code points in the same order).
  t := translate(t,
    U&'\0660\0661\0662\0663\0664\0665\0666\0667\0668\0669\06F0\06F1\06F2\06F3\06F4\06F5\06F6\06F7\06F8'
    || U&'\06F9\07C0\07C1\07C2\07C3\07C4\07C5\07C6\07C7\07C8\07C9\0966\0967\0968\0969\096A\096B\096C\096D'
    || U&'\096E\096F\09E6\09E7\09E8\09E9\09EA\09EB\09EC\09ED\09EE\09EF\0A66\0A67\0A68\0A69\0A6A\0A6B\0A6C'
    || U&'\0A6D\0A6E\0A6F\0AE6\0AE7\0AE8\0AE9\0AEA\0AEB\0AEC\0AED\0AEE\0AEF\0B66\0B67\0B68\0B69\0B6A\0B6B'
    || U&'\0B6C\0B6D\0B6E\0B6F\0BE6\0BE7\0BE8\0BE9\0BEA\0BEB\0BEC\0BED\0BEE\0BEF\0C66\0C67\0C68\0C69\0C6A'
    || U&'\0C6B\0C6C\0C6D\0C6E\0C6F\0CE6\0CE7\0CE8\0CE9\0CEA\0CEB\0CEC\0CED\0CEE\0CEF\0D66\0D67\0D68\0D69'
    || U&'\0D6A\0D6B\0D6C\0D6D\0D6E\0D6F\0DE6\0DE7\0DE8\0DE9\0DEA\0DEB\0DEC\0DED\0DEE\0DEF\0E50\0E51\0E52'
    || U&'\0E53\0E54\0E55\0E56\0E57\0E58\0E59\0ED0\0ED1\0ED2\0ED3\0ED4\0ED5\0ED6\0ED7\0ED8\0ED9\0F20\0F21'
    || U&'\0F22\0F23\0F24\0F25\0F26\0F27\0F28\0F29\1040\1041\1042\1043\1044\1045\1046\1047\1048\1049\1090'
    || U&'\1091\1092\1093\1094\1095\1096\1097\1098\1099\17E0\17E1\17E2\17E3\17E4\17E5\17E6\17E7\17E8\17E9'
    || U&'\1810\1811\1812\1813\1814\1815\1816\1817\1818\1819\1946\1947\1948\1949\194A\194B\194C\194D\194E'
    || U&'\194F\19D0\19D1\19D2\19D3\19D4\19D5\19D6\19D7\19D8\19D9\1A80\1A81\1A82\1A83\1A84\1A85\1A86\1A87'
    || U&'\1A88\1A89\1A90\1A91\1A92\1A93\1A94\1A95\1A96\1A97\1A98\1A99\1B50\1B51\1B52\1B53\1B54\1B55\1B56'
    || U&'\1B57\1B58\1B59\1BB0\1BB1\1BB2\1BB3\1BB4\1BB5\1BB6\1BB7\1BB8\1BB9\1C40\1C41\1C42\1C43\1C44\1C45'
    || U&'\1C46\1C47\1C48\1C49\1C50\1C51\1C52\1C53\1C54\1C55\1C56\1C57\1C58\1C59\A620\A621\A622\A623\A624'
    || U&'\A625\A626\A627\A628\A629\A8D0\A8D1\A8D2\A8D3\A8D4\A8D5\A8D6\A8D7\A8D8\A8D9\A900\A901\A902\A903'
    || U&'\A904\A905\A906\A907\A908\A909\A9D0\A9D1\A9D2\A9D3\A9D4\A9D5\A9D6\A9D7\A9D8\A9D9\A9F0\A9F1\A9F2'
    || U&'\A9F3\A9F4\A9F5\A9F6\A9F7\A9F8\A9F9\AA50\AA51\AA52\AA53\AA54\AA55\AA56\AA57\AA58\AA59\ABF0\ABF1'
    || U&'\ABF2\ABF3\ABF4\ABF5\ABF6\ABF7\ABF8\ABF9\FF10\FF11\FF12\FF13\FF14\FF15\FF16\FF17\FF18\FF19'
    || U&'\+0104A0\+0104A1\+0104A2\+0104A3\+0104A4\+0104A5\+0104A6\+0104A7\+0104A8\+0104A9\+010D30\+010D31'
    || U&'\+010D32\+010D33\+010D34\+010D35\+010D36\+010D37\+010D38\+010D39\+010D40\+010D41\+010D42\+010D43'
    || U&'\+010D44\+010D45\+010D46\+010D47\+010D48\+010D49\+011066\+011067\+011068\+011069\+01106A\+01106B'
    || U&'\+01106C\+01106D\+01106E\+01106F\+0110F0\+0110F1\+0110F2\+0110F3\+0110F4\+0110F5\+0110F6\+0110F7'
    || U&'\+0110F8\+0110F9\+011136\+011137\+011138\+011139\+01113A\+01113B\+01113C\+01113D\+01113E\+01113F'
    || U&'\+0111D0\+0111D1\+0111D2\+0111D3\+0111D4\+0111D5\+0111D6\+0111D7\+0111D8\+0111D9\+0112F0\+0112F1'
    || U&'\+0112F2\+0112F3\+0112F4\+0112F5\+0112F6\+0112F7\+0112F8\+0112F9\+011450\+011451\+011452\+011453'
    || U&'\+011454\+011455\+011456\+011457\+011458\+011459\+0114D0\+0114D1\+0114D2\+0114D3\+0114D4\+0114D5'
    || U&'\+0114D6\+0114D7\+0114D8\+0114D9\+011650\+011651\+011652\+011653\+011654\+011655\+011656\+011657'
    || U&'\+011658\+011659\+0116C0\+0116C1\+0116C2\+0116C3\+0116C4\+0116C5\+0116C6\+0116C7\+0116C8\+0116C9'
    || U&'\+0116D0\+0116D1\+0116D2\+0116D3\+0116D4\+0116D5\+0116D6\+0116D7\+0116D8\+0116D9\+0116DA\+0116DB'
    || U&'\+0116DC\+0116DD\+0116DE\+0116DF\+0116E0\+0116E1\+0116E2\+0116E3\+011730\+011731\+011732\+011733'
    || U&'\+011734\+011735\+011736\+011737\+011738\+011739\+0118E0\+0118E1\+0118E2\+0118E3\+0118E4\+0118E5'
    || U&'\+0118E6\+0118E7\+0118E8\+0118E9\+011950\+011951\+011952\+011953\+011954\+011955\+011956\+011957'
    || U&'\+011958\+011959\+011BF0\+011BF1\+011BF2\+011BF3\+011BF4\+011BF5\+011BF6\+011BF7\+011BF8\+011BF9'
    || U&'\+011C50\+011C51\+011C52\+011C53\+011C54\+011C55\+011C56\+011C57\+011C58\+011C59\+011D50\+011D51'
    || U&'\+011D52\+011D53\+011D54\+011D55\+011D56\+011D57\+011D58\+011D59\+011DA0\+011DA1\+011DA2\+011DA3'
    || U&'\+011DA4\+011DA5\+011DA6\+011DA7\+011DA8\+011DA9\+011DE0\+011DE1\+011DE2\+011DE3\+011DE4\+011DE5'
    || U&'\+011DE6\+011DE7\+011DE8\+011DE9\+011F50\+011F51\+011F52\+011F53\+011F54\+011F55\+011F56\+011F57'
    || U&'\+011F58\+011F59\+016130\+016131\+016132\+016133\+016134\+016135\+016136\+016137\+016138\+016139'
    || U&'\+016A60\+016A61\+016A62\+016A63\+016A64\+016A65\+016A66\+016A67\+016A68\+016A69\+016AC0\+016AC1'
    || U&'\+016AC2\+016AC3\+016AC4\+016AC5\+016AC6\+016AC7\+016AC8\+016AC9\+016B50\+016B51\+016B52\+016B53'
    || U&'\+016B54\+016B55\+016B56\+016B57\+016B58\+016B59\+016D70\+016D71\+016D72\+016D73\+016D74\+016D75'
    || U&'\+016D76\+016D77\+016D78\+016D79\+01CCF0\+01CCF1\+01CCF2\+01CCF3\+01CCF4\+01CCF5\+01CCF6\+01CCF7'
    || U&'\+01CCF8\+01CCF9\+01D7CE\+01D7CF\+01D7D0\+01D7D1\+01D7D2\+01D7D3\+01D7D4\+01D7D5\+01D7D6\+01D7D7'
    || U&'\+01D7D8\+01D7D9\+01D7DA\+01D7DB\+01D7DC\+01D7DD\+01D7DE\+01D7DF\+01D7E0\+01D7E1\+01D7E2\+01D7E3'
    || U&'\+01D7E4\+01D7E5\+01D7E6\+01D7E7\+01D7E8\+01D7E9\+01D7EA\+01D7EB\+01D7EC\+01D7ED\+01D7EE\+01D7EF'
    || U&'\+01D7F0\+01D7F1\+01D7F2\+01D7F3\+01D7F4\+01D7F5\+01D7F6\+01D7F7\+01D7F8\+01D7F9\+01D7FA\+01D7FB'
    || U&'\+01D7FC\+01D7FD\+01D7FE\+01D7FF\+01E140\+01E141\+01E142\+01E143\+01E144\+01E145\+01E146\+01E147'
    || U&'\+01E148\+01E149\+01E2F0\+01E2F1\+01E2F2\+01E2F3\+01E2F4\+01E2F5\+01E2F6\+01E2F7\+01E2F8\+01E2F9'
    || U&'\+01E4F0\+01E4F1\+01E4F2\+01E4F3\+01E4F4\+01E4F5\+01E4F6\+01E4F7\+01E4F8\+01E4F9\+01E5F1\+01E5F2'
    || U&'\+01E5F3\+01E5F4\+01E5F5\+01E5F6\+01E5F7\+01E5F8\+01E5F9\+01E5FA\+01E950\+01E951\+01E952\+01E953'
    || U&'\+01E954\+01E955\+01E956\+01E957\+01E958\+01E959\+01FBF0\+01FBF1\+01FBF2\+01FBF3\+01FBF4\+01FBF5'
    || U&'\+01FBF6\+01FBF7\+01FBF8\+01FBF9\A7F1\+01CCD6\+01CCD7\+01CCD8\+01CCD9\+01CCDA\+01CCDB\+01CCDC'
    || U&'\+01CCDD\+01CCDE\+01CCDF\+01CCE0\+01CCE1\+01CCE2\+01CCE3\+01CCE4\+01CCE5\+01CCE6\+01CCE7\+01CCE8'
    || U&'\+01CCE9\+01CCEA\+01CCEB\+01CCEC\+01CCED\+01CCEE\+01CCEF\+01CCF0\+01CCF1\+01CCF2\+01CCF3\+01CCF4'
    || U&'\+01CCF5\+01CCF6\+01CCF7\+01CCF8\+01CCF9'
    || U&'\0430\0435\043E\0440\0441\0443\0445\0456\0458\0455\0501\051B\051D\04CF\04BB\03B1\03BF\03B5\03C1\03BD\03B9\03BA\03C4\03C5\03C7\0131\0410\0415\041E\0420\0421\0423\0425\0406\0408\0405\04BA\0391\039F\0395\03A1\039D\0399\039A\03A4\03A5\03A7\FF20\FF0E',
    '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789'
    || '012345678901234567890123456789012345678901234567890123456789sabcdefghijklmnopqrstuvwxyz0123456789'
    || 'aeopcyxijsdqwlhaoepviktuxiaeopcyxijshaoepniktyx@.');
  -- Characters that render as nothing are removed (INVISIBLE_SOURCE in contactGuard.ts).
  -- U+001E and U+001F are the split check's separators and are kept.
  t := regexp_replace(t,
    '[\u0001-\u0008\u000e-\u001d\u007f-\u009f\u00ad\u034f\u0600-\u0605\u061c\u06dd\u070f'
    || '\u0890\u0891\u08e2\u115f\u1160\u17b4\u17b5\u180b-\u180f\u200b-\u200f\u202a-\u202e\u2060-\u206f\u2800'
    || '\u3164\ufe00-\ufe0f\ufeff\uffa0\ufff9-\ufffb\U000110bd\U000110cd\U00013430-\U0001343f\U0001bca0-\U0001bca3'
    || '\U0001d173-\U0001d17a\U000e0000-\U000e007f\U000e0100-\U000e01ef]', '', 'g');
  -- Whitespace of any kind is one space.
  t := regexp_replace(t, '[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+', ' ', 'g');
  t := regexp_replace(t, '(?<=[0-9])o(?=[0-9])', '0', 'g');
  t := regexp_replace(t, '(?<=[0-9])[il](?=[0-9])', '1', 'g');
  t := regexp_replace(t, '(?<=[0-9]{4})o(?![a-z0-9])', '0', 'g');
  -- Dates and clock times are not phone numbers.
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])', '\1 date ', 'g');
  t := regexp_replace(t, '(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])', '\1 time ', 'g');
  return t;
end;
$$;
revoke execute on function private.contact_normalise(text) from public, anon, authenticated;

-- A phone number in normalised text (hasPhone in contactGuard.ts). Digits split by separators are joined, keeping a
-- "#" where each separator was, and a mobile number may start and end at any group boundary.
create function private.contact_has_phone(t text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  marked text;
  joined text;
  worded text;
begin
  marked := regexp_replace(t, '([0-9]{4,})[[:space:]]*,[[:space:]]*(?=[0-9]{4,})', '\1#', 'g');
  marked := regexp_replace(marked, '([0-9])([[:space:]().+/_-]+|,)(?=[0-9])', '\1#', 'g');
  joined := replace(marked, '#', '');
  worded := regexp_replace(marked,
    '([0-9](#?[0-9]){3,})[[:space:],.-]+([a-z]{1,8}[[:space:],.-]+){1,2}(?=[0-9](#?[0-9]){3,})', '\1#', 'g');
  return marked ~ '(^|[^0-9])(\+?9#?1#?|0#?)?[6-9](#?[0-9]){9}([^0-9]|$)'
      or worded ~ '(^|[^0-9])(\+?9#?1#?|0#?)?[6-9](#?[0-9]){9}([^0-9]|$)'
      or joined ~ '(\+|(^|[^0-9])00)[0-9]{9,14}'
      or marked ~ '(^|[^0-9])0#?[1-9](#?[0-9]){9}([^0-9]|$)'
      or t ~ '[0-9]{11,}'
      or t ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|ek|teen|char|paanch|panch|chhe|saat|aath|nau)'
              || '(?![a-z0-9])[[:space:],.-]*){7,}');
end;
$$;
revoke execute on function private.contact_has_phone(text) from public, anon, authenticated;

create or replace function private.contact_rules(p_units text, p_strict boolean default true)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  t text;
  t_glued text;
  tld text := 'com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio';
  not_domains text := 'me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|'
                      || 'see|call|text|later|soon|morning|evening|night|today|tomorrow';
  providers text := 'gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail';
  ask text := 'do|dedo|de|de do|bhejo|bhej do|batao|bata do|send|share|please|pls|plz|milega|chahiye|dena';
  fin text := '(?![a-z0-9])';
  apps_re text;
  phrases_re text;
  fee_re text;
  -- v9: misspellings of "direct" and "payment", paying in cash, in person or "straight" (DIRECT in contactGuard.ts).
  dir text := 'd[i1!l|]?r+[e3]*c+t+';
  direct text;
  frag text;
  part text;
  parts text[];
  turn text;
  turns text[];
  rest text := '';
  rest_glued text := '';
  unit text;
  unit_parts text[];
  exempt boolean;
  opened boolean;
  u_text text[] := '{}';
  u_exempt boolean[] := '{}';
  u_glued text[] := '{}';
  glued text;
  prev_msg boolean;
  i int;
  courtesy text := '^((thanks|thank you|ok|okay|great|cool|bye|please|pls|plz|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)[,.!?]*( ?(🙂|😊|👍|🙏|😀|😃|✅))*[,.!?]* ?)+$';
begin
  direct := '(^|[^a-z0-9])((pay|paying|py|pai) ?(me|you|u) ?(' || dir || '(ly|lly|li|ley|ely)?|outside|offline|cash|in cash|by cash|'
            || 'personally|in person|by hand|in hand|straight(?! (away|from|through|thru|via|in|on|using|to the app)(?![a-z])))'
            || '|' || dir || ' ?((payments?|paymnts?|pymnts?|paymants?|paymets?|paiments?|pmts?)|deals?|bookings?|contact))' || fin;
  -- p_units is normalised text in which chr(30) separates turns and chr(31) joins messages of one turn.
  t := regexp_replace(translate(coalesce(p_units, ''), chr(30) || chr(31), '  '), ' {2,}', ' ', 'g');
  if btrim(t, ' ') = '' then return null; end if;

  -- Phone numbers: the text, and (v9) the digit-only messages of a split check read together.
  parts := regexp_split_to_array(coalesce(p_units, ''), '[' || chr(30) || chr(31) || ']');
  if cardinality(parts) >= 2 then
    frag := null;
    i := 0;
    foreach part in array parts loop
      part := btrim(part, ' ');
      if part ~ '^[0-9 ().+/_,.#-]+$' and length(regexp_replace(part, '[^0-9]', '', 'g')) >= 2 then
        frag := case when frag is null then part else frag || ' ' || part end;
        i := i + 1;
      end if;
    end loop;
    if i < 2 then frag := null; end if;
  end if;
  if private.contact_has_phone(t) or (frag is not null and private.contact_has_phone(frag)) then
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

  -- v9: within one turn, consecutive messages are also read glued where both sides are letters ("whats" "app me").
  t_glued := '';
  foreach turn in array string_to_array(coalesce(p_units, ''), chr(30)) loop
    glued := '';
    foreach part in array string_to_array(turn, chr(31)) loop
      part := btrim(part, ' ');
      if part = '' then continue; end if;
      glued := case when glued = '' then part
                    when glued ~ '[a-z]$' and part ~ '^[a-z]' then glued || part
                    else glued || ' ' || part end;
    end loop;
    t_glued := t_glued || ' ' || glued;
  end loop;
  t_glued := regexp_replace(t_glued, ' {2,}', ' ', 'g');

  apps_re := '(^|[^a-z0-9])(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\.me|wa\.me|insta(gram)?|insta id|ig id|'
          || 'snap ?chat|snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|'
          || 'paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim|'
          || 'tele ?gram|telegarm|telegrm|telgram|teligram|telegaram|tlgrm|snpchat|snapcht|snapchet|instagaram|instgram|'
          || 'whtsapp|whtsap|whatsaap|watsaap|vatsap|viber|botim)' || fin
          || '|(^|[^a-z0-9])(tg|tele|snap|sc|ig|wa|insta|telegram|snapchat)[[:space:]]*[:=,-]?[[:space:]]*@?[a-z][a-z0-9]*([._][a-z0-9]+|[0-9]+)'
          || '|(^|[^a-z0-9])(wa|tg|ig|insta|snap) (pe|par)' || fin
          || '|(^|[^a-z0-9])(on|pe|par|via) (tg|snap|ig|wa|the ?gram)' || fin
          || '|(^|[^a-z0-9])(chat|talk|message|msg|text|ping|dm|add|find|contact|reach|baat)( me| karo| kar| karte| karna)? (on|pe|par|via) tele' || fin
          || '|(^|[^a-z0-9])(snap|tg) (me|kar|karo|karna|kardo)' || fin
          || '(?! (a |an |the |this |that |some |your |ur |my )?(photo|pic|picture|selfie|image|menu|video|view|shot)s?(?![a-z0-9]))';
  if t ~ apps_re or t_glued ~ apps_re then return 'app'; end if;

  phrases_re := '(^|[^a-z0-9])((mobile|phone|contact|cell|whatsapp|watsapp) ?(no(?![a-z0-9-])|num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) ?(num|number|nmbr|nambar|numbr)' || fin
          || '|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) no\.? ?(' || ask || '|kya hai|hai kya|kya|\?)'
          || '|number ?(' || ask || ')' || fin || '|contact (karo|karna|kar lo|details|info)' || fin
          || '|(call|text|msg|message|ping) me (on|at)' || fin
          || '|(add|follow|reach) me (on|via|pe|par)' || fin
          || '(?! (the |this |that |a |an )?(in-app |in app )?(map|maps|booking|bookings|app|rentmate|platform|chat|call|video|list|calendar|location|route|way)(?![a-z0-9]))'
          || '|(talk|chat|baat|continue|deal|pay|payment|book|booking|meet|contact|connect|move)( directly| direct)? '
          || '(outside|off|without|bina) (the |this |of the )?(app|platform|rentmate)' || fin
          || '(?! ?(store|stores|glitch|glitches|issue|issues|bug|bugs|update|updates|crash|crashes|problem|problems|error|errors|notification|notifications|ui|design)(?![a-z0-9]))'
          || '|(app|rentmate|platform) (ke|se) bahar' || fin
          || '|(my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka) personal (chat|id|contact|number|no|account|dm)' || fin
          || '|(to|on|in|into|pe|par) (a |my |your )?personal (chat|dm|id)' || fin
          || '|personal (id|contact|number)' || fin || ')'
          || '|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|इंस्टा|टेलीग्राम|ईमेल|ई-मेल';
  if t ~ phrases_re or t_glued ~ phrases_re then return 'phrase'; end if;

  -- v9: fee avoidance, cancel-for-cash and settling outside the platform (FEE_AVOIDANCE in contactGuard.ts).
  fee_re := '(^|[^a-z0-9])('
          || '(skip|skipping|avoid|avoiding|bypass|bypassing|dodge|dodging|evade|evading|escape|save on|cut out|get around|'
          || 'work around)( paying)?( the| any| all| their| its| those| these| that)?( rentmate''s| rentmate| app''s| app| '
          || 'platform''s| platform)?( service| booking| platform| app)? (fees?|commissions?|cut|margin|percentage|middle ?man|'
          || 'middlemen)'
          || '|cut out (the )?(app|platform|rentmate)'
          || '|(without|minus|free of|w/o|bina) (the )?(rentmate|app|platform)(''s)? (fees?|commissions?|cut|charges?)'
          || '|(why|don''t|dont|do not|never|no need to|no point in) (give|giving|pay|paying)( to)? (rentmate|the app|the '
          || 'platform|app|platform)( a| any| their| its| the)?( [0-9]+ ?%| percent| commission| fees?| cut| anything| money| '
          || 'extra| a single rupee)'
          || '|cancel[a-z]*( [a-z'']+){0,4} (booking|request|it)( [a-z'',]+){0,4} (pay|give|hand)( you| u| me)?( the| in| by| '
          || 'with)? cash(?! ?back)'
          || '|(settle|settling|settlement|pay|paying|payment|payments|deal|dealing|transaction|transact)( it| up| this| '
          || 'that| the rest| everything| the payment| directly| privately)? (outside|offline|off-app|offapp|off the (app|'
          || 'platform)|off platform|privately|in private|between us|between ourselves)'
          || '|(transfer|send|give|hand)( me| you| u)?( the| your| my)? (money|amount|payment|cash)( to me| to you| to u)? '
          || '(directly|personally|in person|in cash|in hand|outside|offline)'
          || '|cash (on|at|when|after|upon) (the day|meeting|the meeting|the spot|spot|arrival|we meet|i arrive|you arrive)'
          || '|(do|take|move|keep|doing|taking) (it|this|things|the chat|the deal|the payment|everything) (off-app|offapp|'
          || 'off the (app|platform))'
          || '|off-app|offapp)' || fin;
  if t ~ fee_re or t_glued ~ fee_re then return 'phrase'; end if;

  -- v6-v8: a negation of the app anywhere cancels every exemption.
  if t ~ ('(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)'
          || '( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin)
     or t ~ ('n''t( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)' || fin) then
    if t ~ direct or t_glued ~ direct then return 'phrase'; end if;
    return null;
  end if;

  -- v8: per turn (chr(30)), messages (chr(31)) form sentence units (exemptTurn in contactGuard.ts). v9: the non-exempt
  -- messages are also read glued; an exempt unit is a hard break.
  foreach turn in array string_to_array(coalesce(p_units, ''), chr(30)) loop
    u_text := '{}'; u_exempt := '{}'; u_glued := '{}';
    unit := null;
    exempt := false;
    unit_parts := '{}';
    foreach part in array string_to_array(turn, chr(31)) loop
      part := btrim(regexp_replace(part, ' {2,}', ' ', 'g'), ' ');
      opened := unit is not null and unit ~ direct;
      if unit is not null and (opened or (part !~ direct and (unit || ' ' || part) ~ direct)) then
        if opened then
          exempt := exempt and (private.contact_exempt_unit(part) or part ~ courtesy);
        else
          exempt := private.contact_exempt_unit(unit || ' ' || part);
        end if;
        unit := unit || ' ' || part;
        unit_parts := unit_parts || part;
      else
        if unit is not null then
          u_text := u_text || unit; u_exempt := u_exempt || exempt; u_glued := u_glued || array_to_string(unit_parts, chr(31));
        end if;
        unit := part;
        unit_parts := array[part];
        exempt := private.contact_exempt_unit(part);
      end if;
    end loop;
    if unit is not null then
      u_text := u_text || unit; u_exempt := u_exempt || exempt; u_glued := u_glued || array_to_string(unit_parts, chr(31));
    end if;
    glued := '';
    prev_msg := false;
    for i in 1 .. coalesce(cardinality(u_text), 0) loop
      rest := rest || ' ' || case when u_exempt[i] then ' ' else u_text[i] end;
      if u_exempt[i] then
        glued := glued || ' | ';
        prev_msg := false;
      else
        foreach part in array string_to_array(u_glued[i], chr(31)) loop
          continue when part = '';
          if prev_msg and glued ~ '[a-z]$' and part ~ '^[a-z]' then
            glued := glued || part;
          else
            glued := glued || ' ' || part;
          end if;
          prev_msg := true;
        end loop;
      end if;
    end loop;
    rest_glued := rest_glued || ' | ' || glued;
  end loop;
  if rest ~ direct or rest_glued ~ direct then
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
  collapsed text;
  pos int;
  run text;
  pre text;
  guard int := 0;
  run_re text := '(^|[^a-z0-9])(([a-z][ ._*|/\\·•-]+){2,}[a-z])(?![a-z0-9])';
begin
  t := private.contact_normalise(p_text);
  if t = '' then return null; end if;
  k := private.contact_rules(t, p_strict);
  if k is not null then return k; end if;
  -- v8: the same rules on the reading with separators between letters as spaces; either reading is enough.
  spaced := regexp_replace(t, '([a-z])[-_|/\\·•]+(?=[a-z])', '\1 ', 'g');
  if spaced <> t then
    k := private.contact_rules(spaced, p_strict);
    if k is not null then return k; end if;
  end if;
  -- v9: and on the reading in which runs of three or more single letters are words ("p a y", "d.i.r.e.c.t.l.y"),
  -- left to right like a global replace (LETTER_RUN in contactGuard.ts).
  collapsed := t;
  pos := 1;
  loop
    guard := guard + 1;
    exit when guard > 200;
    pos := regexp_instr(collapsed, run_re, pos, 1, 0, '', 2);
    exit when pos is null or pos = 0;
    run := regexp_substr(collapsed, run_re, pos - case when pos > 1 then 1 else 0 end, 1, '', 2);
    exit when run is null;
    pre := regexp_replace(run, '[ ._*|/\\·•-]+', '', 'g');
    collapsed := overlay(collapsed placing pre from pos for length(run));
    pos := pos + length(pre);
  end loop;
  if collapsed = t then return null; end if;
  return private.contact_rules(collapsed, p_strict);
end;
$$;
revoke execute on function private.contact_info_joined(text, boolean) from public, anon, authenticated;

-- The split check (findSplitContactInfo in contactGuard.ts). v9: one lock per conversation; created_at is set under
-- it; every run of recent messages ending with the new one is checked.
create or replace function private.reject_split_contact()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  me uuid := (select auth.uid());
  conv uuid;
  bodies text[];
  ats timestamptz[];
  seps text[];
  n int;
  i int;
  j int;
  prior text;
  sep text;
  nxt text;
  k text;
begin
  if me is null then return new; end if;
  if tg_table_name = 'booking_messages' then
    if coalesce(new.kind, 'text') <> 'text' then return new; end if;
    conv := new.booking_id;
    -- One lock per conversation, held until commit: the messages of a conversation are checked one at a time, and
    -- each is stored with a time later than every message already stored. The stored order is the checked order.
    perform pg_advisory_xact_lock(hashtextextended('chat:b:' || conv::text, 0));
    new.created_at := greatest(clock_timestamp(),
      coalesce((select max(m.created_at) from public.booking_messages m where m.booking_id = conv), '-infinity'::timestamptz)
      + interval '1 microsecond');
    select array_agg(y.body order by y.created_at), array_agg(y.created_at order by y.created_at)
      into bodies, ats
      from (select m.body, m.created_at from public.booking_messages m
            where m.booking_id = conv and m.sender_id = me and m.kind = 'text'
              and m.created_at > new.created_at - interval '15 minutes'
            order by m.created_at desc limit 5) y;
  elsif tg_table_name = 'messages' then
    conv := new.match_id;
    perform pg_advisory_xact_lock(hashtextextended('chat:m:' || conv::text, 0));
    new.created_at := greatest(clock_timestamp(),
      coalesce((select max(m.created_at) from public.messages m where m.match_id = conv), '-infinity'::timestamptz)
      + interval '1 microsecond');
    select array_agg(y.body order by y.created_at), array_agg(y.created_at order by y.created_at)
      into bodies, ats
      from (select m.body, m.created_at from public.messages m
            where m.match_id = conv and m.sender_id = me
              and m.created_at > new.created_at - interval '15 minutes'
            order by m.created_at desc limit 5) y;
  else
    return new;
  end if;
  n := coalesce(cardinality(bodies), 0);
  if n = 0 then return new; end if;
  -- chr(31) joins messages of one turn; chr(30) where someone else's text message came in between.
  seps := array_fill(''::text, array[n + 1]);
  for i in 1 .. n loop
    if tg_table_name = 'booking_messages' then
      seps[i + 1] := case when exists (select 1 from public.booking_messages r
                                        where r.booking_id = conv and r.kind = 'text' and r.sender_id is distinct from me
                                          and r.created_at > ats[i]
                                          and r.created_at <= case when i = n then new.created_at else ats[i + 1] end)
                          then chr(30) else chr(31) end;
    else
      seps[i + 1] := case when exists (select 1 from public.messages r
                                        where r.match_id = conv and r.sender_id <> me
                                          and r.created_at > ats[i]
                                          and r.created_at <= case when i = n then new.created_at else ats[i + 1] end)
                          then chr(30) else chr(31) end;
    end if;
    bodies[i] := translate(bodies[i], chr(30) || chr(31), '  ');
  end loop;
  nxt := translate(coalesce(new.body, ''), chr(30) || chr(31), '  ');
  sep := seps[n + 1];
  -- Every run of recent messages ending with the new one, longest first: refuse when the new message completes a
  -- contact detail that the same run without it did not already contain.
  for i in 1 .. n loop
    prior := bodies[i];
    for j in i + 1 .. n loop
      prior := prior || seps[j] || bodies[j];
    end loop;
    k := private.contact_info_joined(prior || sep || nxt);
    if k is not null and private.contact_info_joined(prior) is null then
      raise exception '%', private.contact_message(k) using errcode = '23514', detail = 'contact:' || k,
        hint = 'Contact details split across messages are not allowed either.';
    end if;
  end loop;
  return new;
end;
$$;
revoke execute on function private.reject_split_contact() from public, anon, authenticated;

-- v9: this trigger runs after private.reject_split_contact (triggers fire in name order) and used to reset created_at
-- to now(). It now keeps the time set under the conversation lock. Everything else is unchanged.
create or replace function private.screen_booking_message()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  -- Members can only write booking_id and body (column grants), so a client row always arrives as kind 'text'.
  -- System events are written by private.booking_system_message with kind 'system' and no sender.
  if new.kind = 'text' then
    new.sender_id := (select auth.uid());
    -- v9: the time private.reject_split_contact set under the conversation lock (this trigger runs after it), never
    -- earlier than the clock; previously now(), the transaction's start, which could predate the lock.
    new.created_at := greatest(clock_timestamp(), coalesce(new.created_at, now()));
    if private.prohibited_text(new.body) is not null then
      raise exception 'RentMate does not allow sexual or adult content, escorting or sexual solicitation. Please rephrase.'
        using errcode = '23514';
    end if;
    if (select count(*) from public.booking_messages m where m.sender_id = new.sender_id
        and m.created_at > now() - interval '1 minute') >= 20 then
      raise exception 'You are sending messages too fast. Please wait a moment.' using errcode = 'P0001';
    end if;
  end if;
  return new;
end;
$$;
revoke execute on function private.screen_booking_message() from public;
