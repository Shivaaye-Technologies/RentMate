-- Contact-detail guard, version 13 (redesign after the ninth independent review of 8f8eb18). Append-only.
-- Replaces private.contact_phone_in, private.contact_has_phone_reading, private.contact_has_phone and
-- private.contact_rules (version 12); adds private.contact_join_amounts, private.contact_run_phone,
-- private.contact_split_numbers, private.contact_decode_numbers, private.contact_bank_refused and the two-argument
-- private.contact_phone_in(text, text). Everything else is
-- unchanged; version 12's helpers stay installed but are no longer called.
-- apps/web/src/contactGuard.ts mirrors every step; the regular expressions and word lists are its exported sources,
-- checked verbatim by apps/web/src/contactGuardV13.test.ts, and supabase/tests/contact_guard_v13.sql sends the shared
-- examples and the v13 corpus through the real trigger. docs/CONTACT_FILTER_POLICY.md gives the measured rates.
--
-- The review found that version 12 still allowed:
--  * numbers hidden as labelled amounts ("Rs 987, Rs 654, Rs 3210", "987 tokens 654 tokens 3210 tokens");
--  * two-digit number words, Hindi number words in Devanagari, labelled groups more than 40 characters apart and
--    single digits more than 12 characters apart;
--  * bank-account requests in short or Hinglish wording, a bank transfer whenever the word "app" appeared, cash;
-- and refused one's own bank account mentioned in passing ("I closed my bank account last month").
-- Version 13:
--  * reads every number in the text, and in a second reading every number word (English digits, teens, tens and
--    hundreds; romanised Hindi; Devanagari 0 to 99; run together or with doubled letters), as digit groups; any run
--    of consecutive groups whose digits are exactly a phone number is refused, whatever is between them;
--  * the only exception is a run of two or more prices of a usual shape (180, 729, 1649, 12000); labels and units
--    no longer exempt anything;
--  * bank and cash: requests, someone else's details, transfers into an account, cash and money sent directly are
--    refused; going around the app cancels the in-app exemption; one's own account mentioned is allowed.
-- Every function is "create or replace": re-running this file is harmless. The stored message is never changed.

create or replace function private.contact_join_amounts(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- joinAmounts in contactGuard.ts: clock times ("5:30") become the word "time"; thousands separators inside one
  -- amount are removed ("1,299", "1,29,999"), one match at a time; then ".00" after an amount of two to five digits.
  t text := regexp_replace(coalesce(p_text, ''), ('(^|[^0-9])([01]?[0-9]|2[0-3]):[0-5][0-9](?![0-9])'), '\1 time ', 'g');
  m text[];
  th text := ('(^|[^0-9,])([0-9]{1,2}(,[0-9]{2})*,[0-9]{3})(?![0-9]|,[0-9])');
begin
  loop
    m := regexp_match(t, th);
    exit when m is null;
    t := regexp_replace(t, th, replace(coalesce(m[1], '') || replace(m[2], ',', ''), '\', '\\'));
  end loop;
  return regexp_replace(t, ('(^|[^0-9.,])([0-9]{2,5})[.]0{1,2}(?![0-9])'), '\1\2', 'g');
end;
$$;
revoke execute on function private.contact_join_amounts(text) from public, anon, authenticated;

create or replace function private.contact_run_phone(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- runPhone in contactGuard.ts: a run of consecutive digit groups whose digits are exactly a phone number
  -- (RUN_TARGET_SOURCE), however far apart, unless the run has two or more groups that are all prices
  -- (RUN_PRICE_SOURCE) and none joined to the one before by a single dash or dot (TIGHT_GAP_SOURCE). A single digit
  -- written as a count or time (COUNT_AFTER_SOURCE) next to a longer number ends a run; three or more groups that count
  -- up by one are counting, not a number. Across messages (chr(30)
  -- between them) a run starts at a message's first number and ends at a message's last number. Also two groups of
  -- four or more digits anywhere, in either order, unless both are prices, when the text says how to put them
  -- together (HALVES_CUE_SOURCE); in two messages each must be the only number of its message.
  t text := coalesce(p_text, '');
  target text := ('^((91|0)?[6-9][0-9]{9}|0[1-9][0-9]{9})$');
  price text := ('^([1-9][0-9][09]|[1-9](25|75|95)|[1-9][0-9]([0-9]0|99|49|95|25|75)|[1-9][0-9](000|500|999|499))$');
  count_after text := ('^ *(hours?|hrs?|pm|am|baje|bje|ghante|ghanta|people|persons?|guests?|adults?|kids?|children|log|frie'
      || 'nds?|nights?|days?|mins?|minutes?|weeks?|months?|years?|yrs?|times|seater|o''clock|oclock)(?![a-z])');
  tight text := ('^[-.]$');
  cue text := ('(^|[^a-z])(number|num|no|phone|mobile|cell|call|contact|whatsapp|digits?|starts?|starting|begins?|be'
      || 'ginning|ends?|ending|first|last|half|halves|part|parts|rest|remaining|reverse|reversed|backwards|bef'
      || 'ore|after|swap|then|next|pehle|baad|shuru|aakhri|baaki|aage|peeche)(?![a-z])');
  g_d text[] := '{}';
  g_e int[] := '{}';
  g_seg int[] := '{}';
  g_p boolean[] := '{}';
  g_c boolean[] := '{}';
  g_t boolean[] := '{}';
  g_f boolean[] := '{}';
  g_l boolean[] := '{}';
  pos int := 1;
  at int := 1;
  seg int := 0;
  s int;
  e int;
  d text;
  gap text;
  n int;
  i int;
  j int;
  k int;
  digits text;
  all_price boolean;
  counting boolean;
begin
  loop
    s := regexp_instr(t, '[0-9]+', pos);
    exit when s is null or s = 0;
    d := regexp_substr(t, '[0-9]+', s);
    e := s + length(d);
    gap := substr(t, at, s - at);
    seg := seg + length(gap) - length(replace(gap, chr(30), ''));
    at := s;
    n := coalesce(cardinality(g_d), 0);
    g_t := g_t || (n > 0 and substr(t, g_e[n], s - g_e[n]) ~ tight);
    g_d := g_d || d;
    g_e := g_e || e;
    g_seg := g_seg || seg;
    g_p := g_p || (d ~ price);
    pos := e;
  end loop;
  n := coalesce(cardinality(g_d), 0);
  for k in 1 .. n loop
    g_f := g_f || (k = 1 or g_seg[k - 1] <> g_seg[k]);
    g_l := g_l || (k = n or g_seg[k + 1] <> g_seg[k]);
    g_c := g_c || (length(g_d[k]) = 1 and substr(t, g_e[k]) ~ count_after
                   and ((k > 1 and length(g_d[k - 1]) >= 2) or (k < n and length(g_d[k + 1]) >= 2)));
  end loop;
  for i in 1 .. n loop
    digits := '';
    all_price := true;
    counting := true;
    j := i;
    while j <= n loop
      exit when g_c[j];
      digits := digits || g_d[j];
      all_price := all_price and g_p[j] and not (j > i and g_t[j]);
      -- Counting ("m8", "m9", "m10" ...): each group one more than the one before.
      counting := counting and (j = i or (length(g_d[j]) <= 6 and length(g_d[j - 1]) <= 6
                                          and g_d[j]::bigint = g_d[j - 1]::bigint + 1));
      exit when length(digits) > 12;
      if (g_seg[i] = g_seg[j] or (g_f[i] and g_l[j])) and digits ~ target and not (j > i and all_price)
         and not (j - i >= 2 and counting) then
        return true;
      end if;
      j := j + 1;
    end loop;
  end loop;
  if not t ~ cue then return false; end if;
  for i in 1 .. n loop
    continue when length(g_d[i]) < 4;
    for j in i + 1 .. n loop
      continue when length(g_d[j]) < 4 or (g_p[i] and g_p[j]);
      continue when g_seg[i] <> g_seg[j] and not (g_f[i] and g_l[i] and g_f[j] and g_l[j]);
      if (g_d[i] || g_d[j]) ~ target or (g_d[j] || g_d[i]) ~ target then
        return true;
      end if;
    end loop;
  end loop;
  return false;
end;
$$;
revoke execute on function private.contact_run_phone(text) from public, anon, authenticated;

create or replace function private.contact_split_numbers(p_token text, p_tight boolean)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- splitWords in contactGuard.ts: the token as the number words it is made of (SPLIT_WORDS), or null. Each step tries
  -- the patterns in order (SPLIT_PATTERNS: longest words first, each letter may repeat) and takes the first that
  -- matches at the start: greedy, or as few letters as possible when p_tight. One pattern at a time.
  words text[] := array['seventeen', 'eighteen', 'fourteen', 'nineteen', 'thirteen', 'fifteen', 'hundred', 'seventy', 'sixteen', 'double', 'eighty', 'eleven', 'fourty', 'ninety', 'paanch', 'shunya', 'thirty', 'triple', 'twelve', 'twenty', 'chaar', 'chhah', 'eight', 'fifty', 'forty', 'panch', 'seven', 'sixty', 'sunya', 'three', 'aath', 'chah', 'char', 'chhe', 'five', 'four', 'nine', 'saat', 'teen', 'zero', 'nau', 'one', 'six', 'ten', 'two', 'do', 'ek'];
  pat text[] := array['s+e+v+e+n+t+e+e+n+', 'e+i+g+h+t+e+e+n+', 'f+o+u+r+t+e+e+n+', 'n+i+n+e+t+e+e+n+', 't+h+i+r+t+e+e+n+', 'f+i+f+t+e+e+n+', 'h+u+n+d+r+e+d+', 's+e+v+e+n+t+y+', 's+i+x+t+e+e+n+', 'd+o+u+b+l+e+', 'e+i+g+h+t+y+', 'e+l+e+v+e+n+', 'f+o+u+r+t+y+', 'n+i+n+e+t+y+', 'p+a+a+n+c+h+', 's+h+u+n+y+a+', 't+h+i+r+t+y+', 't+r+i+p+l+e+', 't+w+e+l+v+e+', 't+w+e+n+t+y+', 'c+h+a+a+r+', 'c+h+h+a+h+', 'e+i+g+h+t+', 'f+i+f+t+y+', 'f+o+r+t+y+', 'p+a+n+c+h+', 's+e+v+e+n+', 's+i+x+t+y+', 's+u+n+y+a+', 't+h+r+e+e+', 'a+a+t+h+', 'c+h+a+h+', 'c+h+a+r+', 'c+h+h+e+', 'f+i+v+e+', 'f+o+u+r+', 'n+i+n+e+', 's+a+a+t+', 't+e+e+n+', 'z+e+r+o+', 'n+a+u+', 'o+n+e+', 's+i+x+', 't+e+n+', 't+w+o+', 'd+o+', 'e+k+'];
  rest text := coalesce(p_token, '');
  res text := '';
  m text;
  k int;
  hit int;
begin
  while rest <> '' loop
    hit := 0;
    for k in 1 .. cardinality(pat) loop
      m := substring(rest from ('^(' || case when p_tight then replace(pat[k], '+', '+?') else pat[k] end || ')'));
      if m is not null and m <> '' then
        hit := k;
        exit;
      end if;
    end loop;
    if hit = 0 then return null; end if;
    res := case when res = '' then words[hit] else res || ' ' || words[hit] end;
    rest := substr(rest, length(m) + 1);
  end loop;
  return res;
end;
$$;
revoke execute on function private.contact_split_numbers(text, boolean) from public, anon, authenticated;

create or replace function private.contact_decode_numbers(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- decodeNumbers in contactGuard.ts: Devanagari number words (DEVANAGARI_NUMBER_WORDS), then letter runs made of
  -- English or Hindi number words written together or with doubled letters split into words (contact_split_numbers;
  -- SPLIT_ALL_SOURCE is a cheap first test), then every romanised Hindi and English number word as its digits
  -- (HINDI_NUMBER_WORDS, ENGLISH_NUMBER_WORDS), then tens, hundreds and doubles composed (NUMBER_COMPOSE).
  t text := coalesce(p_text, '');
  dev_w text[] := array['शून्य', 'एक', 'दो', 'तीन', 'चार', 'पाँच|पांच', 'छह|छः|छे|छ', 'सात', 'आठ', 'नौ', 'दस', 'ग्यारह', 'बारह', 'तेरह', 'चौदह', 'पंद्रह|पन्द्रह', 'सोलह', 'सत्रह', 'अठारह', 'उन्नीस', 'बीस', 'इक्कीस', 'बाईस', 'तेईस', 'चौबीस', 'पच्चीस', 'छब्बीस', 'सत्ताईस', 'अट्ठाईस|अठाईस', 'उनतीस', 'तीस', 'इकतीस|इकत्तीस', 'बत्तीस', 'तैंतीस', 'चौंतीस', 'पैंतीस', 'छत्तीस', 'सैंतीस', 'अड़तीस', 'उनतालीस', 'चालीस', 'इकतालीस', 'बयालीस', 'तैंतालीस', 'चवालीस|चौवालीस', 'पैंतालीस', 'छियालीस', 'सैंतालीस', 'अड़तालीस', 'उनचास', 'पचास', 'इक्यावन', 'बावन', 'तिरेपन|तिरपन', 'चौवन', 'पचपन', 'छप्पन', 'सत्तावन', 'अट्ठावन', 'उनसठ', 'साठ', 'इकसठ', 'बासठ', 'तिरसठ', 'चौंसठ', 'पैंसठ', 'छियासठ', 'सड़सठ|सरसठ', 'अड़सठ', 'उनहत्तर', 'सत्तर', 'इकहत्तर', 'बहत्तर', 'तिहत्तर', 'चौहत्तर', 'पचहत्तर', 'छिहत्तर', 'सतहत्तर', 'अठहत्तर', 'उन्यासी|उनासी', 'अस्सी', 'इक्यासी', 'बयासी', 'तिरासी', 'चौरासी', 'पचासी', 'छियासी', 'सत्तासी', 'अट्ठासी', 'नवासी', 'नब्बे', 'इक्यानवे', 'बानवे', 'तिरानवे', 'चौरानवे', 'पचानवे|पंचानवे', 'छियानवे', 'सत्तानवे', 'अट्ठानवे', 'निन्यानवे'];
  dev_d text[] := array['0', '1', '2', '3', '4', '5', '6', '7', '8', '9', '10', '11', '12', '13', '14', '15', '16', '17', '18', '19', '20', '21', '22', '23', '24', '25', '26', '27', '28', '29', '30', '31', '32', '33', '34', '35', '36', '37', '38', '39', '40', '41', '42', '43', '44', '45', '46', '47', '48', '49', '50', '51', '52', '53', '54', '55', '56', '57', '58', '59', '60', '61', '62', '63', '64', '65', '66', '67', '68', '69', '70', '71', '72', '73', '74', '75', '76', '77', '78', '79', '80', '81', '82', '83', '84', '85', '86', '87', '88', '89', '90', '91', '92', '93', '94', '95', '96', '97', '98', '99'];
  word_map jsonb := '{"shunya":"0","sunya":"0","ek":"1","do":"2","teen":"3","chaar":"4","char":"4","paanch":"5","panch":"5","chhe":"6","chhah":"6","chah":"6","saat":"7","aath":"8","nau":"9","das":"10","gyarah":"11","gyara":"11","barah":"12","baarah":"12","terah":"13","chaudah":"14","chauda":"14","pandrah":"15","pandra":"15","solah":"16","satrah":"17","satra":"17","atharah":"18","athara":"18","atthara":"18","unnis":"19","unnees":"19","unees":"19","bees":"20","tees":"30","chalis":"40","chaalis":"40","chalees":"40","pachas":"50","pachaas":"50","saath":"60","sattar":"70","sattur":"70","assi":"80","nabbe":"90","nabbay":"90","zero":"0","one":"1","two":"2","three":"3","four":"4","five":"5","six":"6","seven":"7","eight":"8","nine":"9","ten":"10","eleven":"11","twelve":"12","thirteen":"13","fourteen":"14","fifteen":"15","sixteen":"16","seventeen":"17","eighteen":"18","nineteen":"19","twenty":"2T","thirty":"3T","forty":"4T","fourty":"4T","fifty":"5T","sixty":"6T","seventy":"7T","eighty":"8T","ninety":"9T","hundred":"H","double":"D","triple":"R"}';
  comp_p text[] := array['([0-9])T[ -]*([1-9])(?![0-9T])', '([0-9])T', '([1-9]) *H( *and)? *([0-9]) +([0-9])(?![0-9])', '([1-9]) *H( *and)? *([0-9]{2})(?![0-9])', '([1-9]) *H( *and)? *([0-9])(?![0-9])', '([1-9]) *H', 'D *([0-9])(?![0-9])', 'R *([0-9])(?![0-9])'];
  comp_r text[] := array['\1\2', '\10', '\1\3\4', '\1\3', '\10\3', '\100', '\1\1', '\1\1\1'];
  split_words text[] := array['seventeen', 'eighteen', 'fourteen', 'nineteen', 'thirteen', 'fifteen', 'hundred', 'seventy', 'sixteen', 'double', 'eighty', 'eleven', 'fourty', 'ninety', 'paanch', 'shunya', 'thirty', 'triple', 'twelve', 'twenty', 'chaar', 'chhah', 'eight', 'fifty', 'forty', 'panch', 'seven', 'sixty', 'sunya', 'three', 'aath', 'chah', 'char', 'chhe', 'five', 'four', 'nine', 'saat', 'teen', 'zero', 'nau', 'one', 'six', 'ten', 'two', 'do', 'ek'];
  split_all text := ('^(s+e+v+e+n+t+e+e+n+|e+i+g+h+t+e+e+n+|f+o+u+r+t+e+e+n+|n+i+n+e+t+e+e+n+|t+h+i+r+t+e+e+n+|f+i+f+t+e+e'
      || '+n+|h+u+n+d+r+e+d+|s+e+v+e+n+t+y+|s+i+x+t+e+e+n+|d+o+u+b+l+e+|e+i+g+h+t+y+|e+l+e+v+e+n+|f+o+u+r+t+y+'
      || '|n+i+n+e+t+y+|p+a+a+n+c+h+|s+h+u+n+y+a+|t+h+i+r+t+y+|t+r+i+p+l+e+|t+w+e+l+v+e+|t+w+e+n+t+y+|c+h+a+a+'
      || 'r+|c+h+h+a+h+|e+i+g+h+t+|f+i+f+t+y+|f+o+r+t+y+|p+a+n+c+h+|s+e+v+e+n+|s+i+x+t+y+|s+u+n+y+a+|t+h+r+e+e'
      || '+|a+a+t+h+|c+h+a+h+|c+h+a+r+|c+h+h+e+|f+i+v+e+|f+o+u+r+|n+i+n+e+|s+a+a+t+|t+e+e+n+|z+e+r+o+|n+a+u+|o'
      || '+n+e+|s+i+x+|t+e+n+|t+w+o+|d+o+|e+k+)+$');
  res text := '';
  pos int := 1;
  s int;
  tok text;
  dec text;
  k int;
begin
  if t ~ '[\u0900-\u097f]' then
    for k in 1 .. cardinality(dev_w) loop
      t := regexp_replace(t, '(^|[^\u0900-\u097f])(' || dev_w[k] || ')(?![\u0900-\u097f])', '\1 ' || dev_d[k] || ' ', 'g');
    end loop;
  end if;
  loop
    s := regexp_instr(t, '[a-z]+', pos);
    exit when s is null or s = 0;
    tok := regexp_substr(t, '[a-z]+', s);
    res := res || substr(t, pos, s - pos);
    dec := null;
    if length(tok) between 2 and 80 and not (tok = any(split_words)) and tok ~ split_all then
      dec := coalesce(private.contact_split_numbers(tok, false), private.contact_split_numbers(tok, true));
    end if;
    res := res || coalesce(dec, tok);
    pos := s + length(tok);
  end loop;
  t := res || substr(t, pos);
  res := '';
  pos := 1;
  loop
    s := regexp_instr(t, '[a-z]+', pos);
    exit when s is null or s = 0;
    tok := regexp_substr(t, '[a-z]+', s);
    res := res || substr(t, pos, s - pos) || coalesce(' ' || (word_map ->> tok) || ' ', tok);
    pos := s + length(tok);
  end loop;
  t := res || substr(t, pos);
  if t ~ '[THDR]' then
    for k in 1 .. cardinality(comp_p) loop
      t := regexp_replace(t, comp_p[k], comp_r[k], 'g');
    end loop;
  end if;
  return t;
end;
$$;
revoke execute on function private.contact_decode_numbers(text) from public, anon, authenticated;

create or replace function private.contact_phone_in(p_text text, p_marked text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- phoneIn in contactGuard.ts (v13): international numbers (+ or 00, nine to fourteen digits) in p_text as before;
  -- every mobile or landline number, joined from any digit groups, is found by contact_run_phone on p_marked (the same
  -- text with chr(30) between messages), amounts joined first. Version 12's joined patterns, price masking and windows
  -- are no longer used.
  d text;
  marked text;
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
begin
  d := regexp_replace(private.contact_join_amounts(p_text), '(?<=[0-9]) *[' || cur || ']+ *(?=[0-9])', ' ', 'g');
  d := regexp_replace(d, '[^a-z0-9+, ' || cur || ']', ' ', 'g');
  d := regexp_replace(d, '(?<=[0-9])[a-z](?=[0-9])', ' ', 'g');
  marked := regexp_replace(d, '([0-9]{4,}) *, *(?=[0-9]{4,})', '\1#', 'g');
  marked := regexp_replace(marked, '([0-9])([ +]+|,+)(?=[0-9])', '\1#', 'g');
  return replace(marked, '#', '') ~ '(\+|(^|[^0-9])00)[0-9]{9,14}'
      or private.contact_run_phone(private.contact_join_amounts(p_marked));
end;
$$;
revoke execute on function private.contact_phone_in(text, text) from public, anon, authenticated;

create or replace function private.contact_phone_in(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
begin
  -- v13: one text (no message boundaries).
  return private.contact_phone_in(p_text, p_text);
end;
$$;
revoke execute on function private.contact_phone_in(text) from public, anon, authenticated;

create or replace function private.contact_has_phone_reading(t text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- hasPhoneReading in contactGuard.ts (v13): the argument may carry chr(30) or chr(31) between messages; every rule
  -- but contact_run_phone reads them as spaces. Eleven or more digits in a row, seven or more spoken digits, or a
  -- number found by contact_phone_in.
  s text := regexp_replace(replace(replace(t, chr(30), ' '), chr(31), ' '), ' {2,}', ' ', 'g');
begin
  return s ~ '[0-9]{11,}'
      or s ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|cha'
              || 'ar|paanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z0-9])[[:space:],.-]*){7,}')
      or private.contact_phone_in(s, t);
end;
$$;
revoke execute on function private.contact_has_phone_reading(text) from public, anon, authenticated;

create or replace function private.contact_has_phone(t text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  dec text;
begin
  -- v13: the text (chr(30) between messages), and the reading in which number words are digits
  -- (contact_decode_numbers).
  if private.contact_has_phone_reading(t) then return true; end if;
  dec := private.contact_decode_numbers(t);
  return dec <> t and private.contact_has_phone_reading(dec);
end;
$$;
revoke execute on function private.contact_has_phone(text) from public, anon, authenticated;

create or replace function private.contact_bank_refused(t text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- bankRefused in contactGuard.ts: the bank and cash decision for one reading.
  off boolean := t ~ ('(^|[^a-z0-9])((instead of|rather than|outside|without|bypass|skip|avoid|no need for|not through|not '
    || 'via|not on|not in|bina)( [a-z'']+){0,3} (the |this )?(app|rentmate|platform)|(app|rentmate|platform)'
    || '( ka| ki| ke|''s)?( [a-z'']+){0,2} (fee|fees|commission|charges?|cut)( [a-z'']+){0,2} (bach|bachega|'
    || 'bachegi|bachenge|bachao|bach jayega|save|saved|avoid|nahi|nhi|mat)|(fee|fees|commission|charges?|cut'
    || ')( [a-z'']+){0,2} (bach|bachega|bachegi|bachenge|bachao|bach jayega|save|saved|avoid))(?![a-z0-9])');
  refund_own boolean;
begin
  if t ~ ('(^|[^a-z0-9])(bank transfer|account number|account no|a/c no|neft|imps|rtgs|ifsc|wire transfer|accou'
    || 'nt transfer)(?![a-z0-9])')
     and (off or t ~ ('(^|[^a-z0-9])((pay|send|transfer|give|deposit|put)( it| the money| money| the amount| amount)? (me|y'
    || 'ou|u|to me|to you)|(to|into|in|on) (my|your|ur|mera|meri|apna|apni) (bank|account|a/c|acc)|(my|your|'
    || 'ur|mera|meri|apna|apni) (bank|account|a/c|acc) (details|number|no|info|pe|par|me|mein)|(share|send|g'
    || 'ive|bhejo|batao|de do|dedo|tell me)( me| us)? (your|ur|my|apna|apni|tera|tumhara|aapka|apka) (bank|a'
    || 'ccount|a/c)|(what''s|whats|what is|kya hai) (your|ur|tera|tumhara|aapka|apka) (bank|account|a/c))(?!'
    || '[a-z0-9])') or not t ~ ('(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund|settings|profile)(?![a-z0-9])')) then
    return true;
  end if;
  if t ~ ('(^|[^a-z0-9])(your|ur|yr|urs|yours|tera|teri|tere|tumhara|tumhari|tumhare|aapka|aapki|aapke|apka|apk'
    || 'i|apke|uska|uski|uske|his|her|their)( [a-z'']+)? ((bank|banks|banking|bank''s|sbi|hdfc|icici|axis|ko'
    || 'tak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of baroda|baroda|federal bank|idbi|rbl|au '
    || 'bank|boi|central bank|indian bank|uco|iob|bandhan)( (account|accounts|acount|accnt|acct|acc|a/c|khat'
    || 'a|khaata|khate|khaate))?|(account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate) ?(de'
    || 'tails?|dtls|info|no|number)|a/c|khata|khaata|khate|ifsc|upi)|(^|[^a-z0-9])(bank|banks|banking|bank'''
    || 's|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of baroda|baroda|f'
    || 'ederal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan|account|accounts|acount|ac'
    || 'cnt|acct|acc|a/c|khata|khaata|khate|khaate)( [a-z'']+){0,3} (tumhara|tumhari|tumhare|tera|teri|tere|'
    || 'aapka|aapki|aapke|apka|apki|apke)(?![a-z0-9])') or t ~ ('(^|[^a-z0-9])((cash|nakad|nagad|nakd)(?! ?back)( [a-z'']+)? (only|dedunga|dedungi|de dunga|de dungi|'
    || 'dunga|dungi|doonga|de dena|dedena|denge|dedenge|de denge|payment|karunga|karungi|karenge|lunga|lungi'
    || '|le lunga|le lungi|loge|logi|le lena|lelena|chalega|chalegi|chalta|accepted|accept|in hand|haath me|'
    || 'hath me|de do|dedo|please|pls|plz)|(only|sirf|just) (cash|nakad|nagad|nakd)(?! ?back)|(settle|settli'
    || 'ng|deal|pay|paying)( it| this| up| the rest)? (in|with|by) (cash|nakad|nagad|nakd)(?! ?back)(?! for)'
    || '|(can we|could we|let''s|lets|shall we|we can|we could) (do|go with|go|use|pay) (cash|nakad|nagad|na'
    || 'kd)(?! ?back)(?! for)|(pay|paying|give|giving|hand|handing)( you| u| me)?( [a-z'']+)?( in| by| with)'
    || '? (cash|nakad|nagad|nakd)(?! ?back)(?! for)|(i|we) (only |just |would |will |''d |''ll )?(prefer|acc'
    || 'ept|take|want to pay|wanna pay)( [a-z'']+)? (cash|nakad|nagad|nakd)(?! ?back)(?! for)|(cash|nakad|na'
    || 'gad|nakd)(?! ?back) (on|at|when|after|upon) (meeting|the meeting|the meet|meet|we meet|arrival|the s'
    || 'pot|spot)(?! for)|(cash|nakad|nagad|nakd)(?! ?back)( [a-z'']+){0,2} (milne|milke|mil ke) (pe|par|ke '
    || 'baad))(?![a-z0-9])')
     or t ~ ('(^|[^a-z0-9])((money|paise|paisa|payment|amount|rupees)( [a-z'']+)? (transfer|bhej|bhejunga|bhej dun'
    || 'ga|send|de dunga|dunga|kar dunga|karunga)( [a-z'']+){0,3} (directly|direct|seedha|sidha|personally|a'
    || 'lag se)|(seedha|sidha) (transfer|bhej|bhejo|pay|payment|paise|paisa))(?![a-z0-9])') then
    return true;
  end if;
  if t ~ ('(^|[^a-z0-9])((send|sending|transfer|transferring|pay|paying|deposit|put|daal|dal|daalo|dalo|daal do'
    || '|dal do|bhej|bhejo|credit|wire|move|jama|dunga|dungi|doonga|dedunga|dedungi|de dunga|de dungi|kar du'
    || 'nga|kar dungi|karunga|karungi|kar dena|kardena)( [a-z'']+){0,4} (to|into|in|on|me|mein|main|mai|pe|p'
    || 'ar|ko)( [a-z'']+){0,2} ((my|mera|meri|mere|apna|apni|apne|our|hamara|hamari|hamare|humara|humari|hum'
    || 'are|your|ur|yr|urs|yours|tera|teri|tere|tumhara|tumhari|tumhare|aapka|aapki|aapke|apka|apki|apke|usk'
    || 'a|uski|uske|his|her|their|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank'
    || '|bank of baroda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan)( '
    || '[a-z'']+)? )?((bank|banks|banking|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes'
    || ' bank|union bank|bank of baroda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uc'
    || 'o|iob|bandhan)( (account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|account|acc'
    || 'ounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate)|(send|sending|transfer|transferring|pay|p'
    || 'aying|deposit|put|daal|dal|daalo|dalo|daal do|dal do|bhej|bhejo|credit|wire|move|jama|dunga|dungi|do'
    || 'onga|dedunga|dedungi|de dunga|de dungi|kar dunga|kar dungi|karunga|karungi|kar dena|kardena)( [a-z'''
    || ']+){0,3} (my|mera|meri|mere|apna|apni|apne|our|hamara|hamari|hamare|humara|humari|humare|your|ur|yr|'
    || 'urs|yours|tera|teri|tere|tumhara|tumhari|tumhare|aapka|aapki|aapke|apka|apki|apke|uska|uski|uske|his'
    || '|her|their)( (sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of bar'
    || 'oda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan))? ((bank|bank'
    || 's|banking|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of'
    || ' baroda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan)( (account'
    || '|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|account|accounts|acount|accnt|acct|'
    || 'acc|a/c|khata|khaata|khate|khaate)( me| mein| main| mai| pe| par| ko)|((my|mera|meri|mere|apna|apni|'
    || 'apne|our|hamara|hamari|hamare|humara|humari|humare|your|ur|yr|urs|yours|tera|teri|tere|tumhara|tumha'
    || 'ri|tumhare|aapka|aapki|aapke|apka|apki|apke|uska|uski|uske|his|her|their)( (sbi|hdfc|icici|axis|kota'
    || 'k|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of baroda|baroda|federal bank|idbi|rbl|au ba'
    || 'nk|boi|central bank|indian bank|uco|iob|bandhan))? )?((bank|banks|banking|bank''s|sbi|hdfc|icici|axi'
    || 's|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of baroda|baroda|federal bank|idbi|rbl'
    || '|au bank|boi|central bank|indian bank|uco|iob|bandhan)( (account|accounts|acount|accnt|acct|acc|a/c|'
    || 'khata|khaata|khate|khaate))?|account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate)( '
    || 'me| mein| main| mai| pe| par| ko)( [a-z'']+){0,2} (send|sending|transfer|transferring|pay|paying|dep'
    || 'osit|put|daal|dal|daalo|dalo|daal do|dal do|bhej|bhejo|credit|wire|move|jama|dunga|dungi|doonga|dedu'
    || 'nga|dedungi|de dunga|de dungi|kar dunga|kar dungi|karunga|karungi|kar dena|kardena))(?![a-z0-9])') then
    return true;
  end if;
  refund_own := t ~ ('(^|[^a-z0-9])(refund|refunds|refunded|refunding)(?![a-z0-9])') and t ~ ('(^|[^a-z0-9])(my|mera|meri|mere|apna|apni|apne|our|hamara|hamari|hamare|humara|humari|humare)( [a-z'
    || ''']+)? ((bank|banks|banking|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|u'
    || 'nion bank|bank of baroda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|b'
    || 'andhan)( (account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|account|accounts|a'
    || 'count|accnt|acct|acc|a/c|khata|khaata|khate|khaate)(?![a-z0-9])') and not off;
  if t ~ ('(^|[^a-z0-9])((share|send|give|drop|tell|batao|bata|bhejo|bhej|bhejna|bhejdo|dedo|dena|dijiye|dijie|'
    || 'dede|provide|forward|text|dm|post|type|likh|likho|whatsapp)( me| us)?( [a-z'']+){0,2} ((bank|banks|b'
    || 'anking|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of ba'
    || 'roda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan)( (account|ac'
    || 'counts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|acount|accnt|acct|acc|a/c|khata|khaata'
    || ')|((bank|banks|banking|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union'
    || ' bank|bank of baroda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandh'
    || 'an)( (account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|acount|accnt|acct|acc|'
    || 'a/c|khata|khaata)( [a-z'']+){0,2} (de|do|dedo|de do|dena|de dena|bhejo|bhej|bhejna|bhej do|bhejdo|ba'
    || 'tao|bata do|share|send|chahiye|milega|please|pls|plz|kya hai|hai kya|dijiye|dede|dedena))(?![a-z0-9]'
    || ')|^((hi|hey|ok|okay|and|bhai|bro|sir|ji|dear|so)[ ,.!]*)*((your|ur|yr|urs|yours|tera|teri|tere|tumha'
    || 'ra|tumhari|tumhare|aapka|aapki|aapke|apka|apki|apke|uska|uski|uske|his|her|their) )?((bank|banks|ban'
    || 'king|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes bank|union bank|bank of baro'
    || 'da|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uco|iob|bandhan)( (account|acco'
    || 'unts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|acount|accnt|acct|acc|a/c|khata|khaata)('
    || ' (details?|no|number|info))? ?[?]') and not refund_own then
    return true;
  end if;
  return t ~ ('(^|[^a-z0-9])((bank|banks|banking|bank''s|sbi|hdfc|icici|axis|kotak|pnb|bob|canara|idfc|indusind|yes'
    || ' bank|union bank|bank of baroda|baroda|federal bank|idbi|rbl|au bank|boi|central bank|indian bank|uc'
    || 'o|iob|bandhan)( (account|accounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate))?|account|acc'
    || 'ounts|acount|accnt|acct|acc|a/c|khata|khaata|khate|khaate)( [a-z]+)? ?(details?|dtls|deets|info|info'
    || 'rmation|no[.]?|nos|number|num|nmbr|numbr)(?![a-z0-9])(?! (longer|more|one|problem|issue|issues|money'
    || '|balance|access|need|worries)(?![a-z]))')
     and (off or not (t ~ ('(^|[^a-z0-9])(debited|deducted|charged|blocked|block ho gaya|block hai|frozen|freeze|hacked|failed|d'
    || 'eclined|refund|refunded|refunds|reversed|credited back|wapas|kat gaya|katt gaya|statement|balance|ot'
    || 'p|linked)(?![a-z0-9])') or t ~ ('(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund|settings|profile)(?![a-z0-9])')));
end;
$$;
revoke execute on function private.contact_bank_refused(text) from public, anon, authenticated;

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
  direct text;
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
  t_apps text;
  t_glued_apps text;
  g text;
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
  -- DIRECT_SOURCE in contactGuard.ts.
  direct := ('(^|[^a-z0-9])((pay|paying|py|pai)( to)? ?(me|mee|you|u|yu)? ?((d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+(ly|'
      || 'lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t+(y|i|ey))|outs'
      || 'ide|offline)|(pay|paying|py|pai) ?(me|mee|you|u|yu) ?(cash|in cash|by cash|via cash|with cash|person'
      || 'ally|in person|by hand|in hand|straight(?! (away|from|through|thru|via|in|on|using|to the app)(?![a-'
      || 'z])))|(pay|paying|py|pai) (d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i'
      || ']+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t+(y|i|ey)) (to )?(me|you|u)|(d ?[iey1!l|]? ?r+ ?[e3'
      || 'i]* ?c+ ?t+(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d[iey1!l|]?r+[e3i]+c+l+t'
      || '+(y|i|ey)) (pay|paying|py|pai)( to)? ?(me|mee|you|u|yu)(?! back(?![a-z]))|(me|mujhe|mujhko|mereko) ('
      || 'd ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+(ly|lly|li|ley|ely|y)?|d[iey1!l|]?r+[e3i]+(c+|t+)(ly|lly|li|ley)|d['
      || 'iey1!l|]?r+[e3i]+c+l+t+(y|i|ey)) (pay|payment|paise|paisa)|d ?[iey1!l|]? ?r+ ?[e3i]* ?c+ ?t+ ?((paym'
      || 'ents?|paymnts?|pymnts?|pymts?|paymts?|paymants?|paymets?|paiments?|pmts?)|pay|deals?|bookings?|conta'
      || 'ct))(?![a-z0-9])');
  -- p_units is normalised text in which chr(30) separates turns and chr(31) joins messages of one turn.
  t := regexp_replace(translate(coalesce(p_units, ''), chr(30) || chr(31), '  '), ' {2,}', ' ', 'g');
  if btrim(t, ' ') = '' then return null; end if;

  -- Phone numbers: the text, and (v9) the digit-only messages of a split check read together.
  parts := regexp_split_to_array(coalesce(p_units, ''), '[' || chr(30) || chr(31) || ']');
  if cardinality(parts) >= 2 then
    frag := null;
    i := 0;
    foreach part in array parts loop
      -- v10: any character but ASCII letters, digits, currency symbols, + and commas is a separator (digitFragments).
      part := btrim(regexp_replace(regexp_replace(part, '[^a-z0-9+, ' || cur || ']', ' ', 'g'), ' {2,}', ' ', 'g'), ' ');
      if part ~ '^[0-9 +,]+$' and length(regexp_replace(part, '[^0-9]', '', 'g')) >= 2 then
        frag := case when frag is null then part else frag || ' ' || part end;
        i := i + 1;
      end if;
    end loop;
    if i < 2 then frag := null; end if;
  end if;
  -- v13: the phone rules read the messages with chr(30) between them (contact_has_phone).
  if private.contact_has_phone(replace(p_units, chr(31), chr(30))) or (frag is not null and private.contact_has_phone(frag)) then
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

  -- v9/v10: consecutive messages are also read glued where both sides are letters ("whats" "app me"), also across the
  -- other person's reply.
  t_glued := '';
  foreach part in array regexp_split_to_array(coalesce(p_units, ''), '[' || chr(30) || chr(31) || ']') loop
    part := btrim(part, ' ');
    continue when part = '';
    t_glued := case when t_glued = '' then part
                    when t_glued ~ '[a-z]$' and part ~ '^[a-z]' then t_glued || part
                    else t_glued || ' ' || part end;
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
  -- v10: a payment app named as a way to pay inside RentMate is not an app to move to (PAYAPP_IN_APP_SOURCE).
  t_apps := t;
  t_glued_apps := t_glued;
  if t ~ ('(^|[^a-z0-9])((upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)\.?( option| options| payment| p'
      || 'ayments| method| methods| top ?up| recharge)?( is| are)?( accepted| available| supported| allowed| e'
      || 'nabled| possible)? (in|on|via|through|inside|within) (the )?(rentmate )?(app|rentmate)|(top ?up|rech'
      || 'arge|add money|add tokens|buy tokens)( [a-z'']+){0,3} (with|via|using|through|by) (upi|u\.p\.i\.?|gp'
      || 'ay|google ?pay|paytm|phone ?pe|bhim)|(app|rentmate)(''s)?( wallet| checkout)?( [a-z'']+){0,2} (accep'
      || 't|accepts|support|supports|take|takes|allow|allows|have|has) (upi|u\.p\.i\.?|gpay|google ?pay|paytm|'
      || 'phone ?pe|bhim))(?![a-z0-9])') and t !~ ('(^|[^a-z0-9])((my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka|his|her) (upi|gpay|paytm|phone'
      || ' ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) ?(id|number|no|pin|handle)|(pay|s'
      || 'end|transfer|give)( it| money| the money| amount| the amount)? (me|you|u) (on|via|through|with|to|by'
      || ') (upi|gpay|paytm|phone ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) (pe|par|se'
      || ') (bhej|bhejo|de|do|dedo|kar|karo|kardo|pay)|called|named|formerly|known as|you use|we use|i use|ins'
      || 'tead|better|rather|lol|jk|just kidding|kidding)(?![a-z0-9])') then
    t_apps := regexp_replace(t, ('(^|[^a-z0-9])(upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)(?![a-z0-9])'), '\1 ', 'g');
  end if;
  if t_glued ~ ('(^|[^a-z0-9])((upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)\.?( option| options| payment| p'
      || 'ayments| method| methods| top ?up| recharge)?( is| are)?( accepted| available| supported| allowed| e'
      || 'nabled| possible)? (in|on|via|through|inside|within) (the )?(rentmate )?(app|rentmate)|(top ?up|rech'
      || 'arge|add money|add tokens|buy tokens)( [a-z'']+){0,3} (with|via|using|through|by) (upi|u\.p\.i\.?|gp'
      || 'ay|google ?pay|paytm|phone ?pe|bhim)|(app|rentmate)(''s)?( wallet| checkout)?( [a-z'']+){0,2} (accep'
      || 't|accepts|support|supports|take|takes|allow|allows|have|has) (upi|u\.p\.i\.?|gpay|google ?pay|paytm|'
      || 'phone ?pe|bhim))(?![a-z0-9])') and t_glued !~ ('(^|[^a-z0-9])((my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka|his|her) (upi|gpay|paytm|phone'
      || ' ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) ?(id|number|no|pin|handle)|(pay|s'
      || 'end|transfer|give)( it| money| the money| amount| the amount)? (me|you|u) (on|via|through|with|to|by'
      || ') (upi|gpay|paytm|phone ?pe|google ?pay|bhim)|(upi|gpay|paytm|phone ?pe|google ?pay|bhim) (pe|par|se'
      || ') (bhej|bhejo|de|do|dedo|kar|karo|kardo|pay)|called|named|formerly|known as|you use|we use|i use|ins'
      || 'tead|better|rather|lol|jk|just kidding|kidding)(?![a-z0-9])') then
    t_glued_apps := regexp_replace(t_glued, ('(^|[^a-z0-9])(upi|u\.p\.i\.?|gpay|google ?pay|paytm|phone ?pe|bhim)(?![a-z0-9])'), '\1 ', 'g');
  end if;
  if t_apps ~ apps_re or t_glued_apps ~ apps_re then return 'app'; end if;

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

  -- FEE_AVOIDANCE_SOURCE in contactGuard.ts (v11: "need" cash only with "only", a payment or "from you").
  fee_re := ('(^|[^a-z0-9])((skip|skipping|bypass|bypassing|dodge|dodging|evade|evading|escape|cut out|get around|'
      || 'work around)( paying)?( the| any| all| their| its| those| these| that)?( rentmate''s| rentmate| app'
      || '''s| app| platform''s| platform)?( service| booking| platform| app)? (fees?|commissions?|cut|margin|p'
      || 'ercentage|middle ?man|middlemen)|cut out (the )?(app|platform|rentmate)|(without|minus|free of|w/o|b'
      || 'ina) (the )?(rentmate|app|platform)(''s)? (fees?|commissions?|cut|charges?)|no (rentmate|app|platfor'
      || 'm)(''s)? (fees?|commissions?|cut)( [a-z'']+){0,3} (if|this way|that way|outside|directly|offline|in '
      || 'cash|cash|between us)|(why|don''t|dont|do not|never|no need to|no point in) (give|giving|pay|paying)'
      || '( to)? (rentmate|the app|the platform|app|platform)( a| any| their| its| the)?( [0-9]+ ?%| percent| '
      || 'commissions?| fees?| cut| a single rupee)|cancel[a-z]*( [a-z'']+){0,4} (booking|request|it)[,.;:!]?('
      || ' [a-z'',]+){0,4} ((pay|give|hand)( you| u| me)?( the| in| by| with)? )?cash(?! ?back)|cancel[a-z]*( '
      || '(it|this|that|the booking|booking|the request|request))?( and| &|,)( then)? (pay|give|send|transfer)'
      || '( it)? (me|you|u)(?! back)|(give|pay|hand)( you| u| me)?( the| in)? cash[,.;:!]?( [a-z'',]+){0,4} ca'
      || 'ncel|cancel[a-z]*( [a-z'',.]+){0,8} (pay|give|hand)( you| u| me)?( the| in| by| with)? cash(?! ?back'
      || ')|cancel (karo|kar do|kardo|kar dena|kar ke|karke|kar)( aur| and|,)?( [a-z]+){0,2} cash|cash only[,.'
      || ';:!]? (no|not|without) (the )?(app|rentmate|platform|online)|(no|not|without) (the )?(app|rentmate|p'
      || 'latform)[,.;:!]? (only )?cash(?! ?back)|(settle|settling|sort|sorting|handle|handling|arrange|arrang'
      || 'ing|manage|managing|figure|work)( (it|this|that|things|everything))?( (out|up))?( (the )?(payment|pa'
      || 'yments|money|rest|amount))?( (out|up))?( (later|directly|separately|personally))? (between us|betwee'
      || 'n ourselves|among ourselves|privately|in private|offline|outside|off-app|off the (app|platform))|(pa'
      || 'y|paying|payment|payments|transaction|transact)( it| this| that| the rest| everything| the payment| '
      || 'directly| privately)? (outside|offline|off-app|offapp|off the (app|platform)|off platform|privately|'
      || 'in private|between ourselves)|(deal|dealing) (outside|offline|off-app|offapp|off the (app|platform)|'
      || 'off platform|privately|in private)|(payment|payments|money|cash)( [a-z]+)? (only )?between us (only|'
      || 'directly|privately|please)|only between us|(transfer|send|give|hand|pay)( me| you| u)?( the| your| m'
      || 'y)? (money|amount|payment|cash)( to me| to you| to u)? (directly|personally|in person|in cash|in han'
      || 'd|outside|offline)|(pay|give|hand|send)( the)? (cash|money|amount|payment) (to me|to you|to u)|(tran'
      || 'sfer|send|pay|deposit)( it| the money| money| the amount| amount)?( to| into| in)? (my|your|ur|mera|'
      || 'meri) (bank|account|a/c|acc)|cash (on|at|when|after|upon) (the day|meeting|the meeting|the spot|spot'
      || '|arrival|we meet|i arrive|you arrive)(?! for (the )?(parking|auto|cab|taxi|tickets?|food|snacks|entr'
      || 'y|tolls?|petrol|fuel|metro|bus|tips?)(?![a-z]))|(i|we) (only |just |prefer to |would rather )?(take|'
      || 'accept|want|prefer) (cash|upi|gpay|bank transfer)( only)?(?! (for|at|to pay|from|back)(?![a-z]))|(i|'
      || 'we) (only |just )?need (cash|upi|gpay|bank transfer) only|(i|we) (only |just )?(need|want|prefer|tak'
      || 'e|accept) (cash|upi|gpay|bank transfer) (payment|payments)|(i|we) (only |just )?need (the |your )?(p'
      || 'ayment|money|amount|it|rest|balance) (in|by|as) cash|(i|we) (only |just )?need cash (from|frm) (you|'
      || 'u)|(tip|tips|tipping) (me|you|u) ?(in|by|with) cash|(pay|give)( me| you| u)?( the)? (rest|balance|re'
      || 'maining|extra|extra hours?|difference|remainder|tip|tips)( amount)? (in|by|with|as) cash|(not|never|'
      || 'don''t|dont|do not|stop|no need to) (use|using) (the )?(app|rentmate|platform) (for|to) (the )?(pay|'
      || 'payment|payments|paying|booking)|(don''t|dont|do not|no need to|let''s not|lets not|never) book (thr'
      || 'ough |via |on |with |in )?(the )?(app|rentmate|platform)(?!''s)|(don''t|dont|do not|no need to|never'
      || ') (tell|inform|let|report)( to)? (rentmate|the app|the platform|support)|skip(ping)? (the )?(app|ren'
      || 'tmate|platform)(?!''s| (tour|intro|tutorial|onboarding|walkthrough|update|updates|ads?)(?![a-z]))|of'
      || 'f the books|(do|take|move|keep|doing|taking) (it|this|things|the chat|the deal|the payment|everythin'
      || 'g) (off-app|offapp|off the (app|platform))|off-app|offapp)(?![a-z0-9])');
  if t ~ fee_re or t_glued ~ fee_re then return 'phrase'; end if;
  -- v10: "avoid"/"save on" a fee only as a suggestion or with an off-platform means; a complaint about RentMate's cut
  -- with paying the other person; bank details unless about the app's wallet with no one named.
  if (t ~ ('(^|[^a-z0-9])(avoid|avoiding|save on|saving on)( paying)?( the| any| all| that| those)?( rentmate''s'
      || '| rentmate| app''s| app| platform''s| platform)?( service| booking| platform| app)? (fees?|commissio'
      || 'ns?|cut|margin|percentage)(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])(avoid|avoiding|save on|saving on)( paying)?( the| any| all| that| those)?( rentmate''s'
      || '| rentmate| app''s| app| platform''s| platform)?( service| booking| platform| app)? (fees?|commissio'
      || 'ns?|cut|margin|percentage)(?![a-z0-9])'))
     and t ~ ('(^|[^a-z0-9])(let''s|lets|we can|we could|we''ll|we will|why not|how about|you can|u can|just|better'
      || ' to|easier to)( [a-z'']+){0,2} (avoid|save)|^ ?(avoid|save on) |(^|[^a-z0-9])(cash|directly|outside|'
      || 'offline|off-app|offapp|gpay|upi|paytm|bank transfer|between us|between ourselves)(?![a-z0-9])') then
    return 'phrase';
  end if;
  if t ~ ('(^|[^a-z0-9])(rentmate|the app|the platform|app|platform) (takes|charges|keeps|eats)( way| far| so)?'
      || ' (too much|a lot|so much|a big cut|a huge cut|[0-9]+ ?%)') and t ~ ('(^|[^a-z0-9])((pay|give|send|transfer)( it)? (me|you|u)(?! (back|through|via|in|on)(?![a-z]))|cash|d'
      || 'irectly)(?![a-z0-9])') then
    return 'phrase';
  end if;
  -- v13: bank and cash intent (contact_bank_refused) on the text and on the text glued across messages. Replaces
  -- the v11 and v12 bank rules.
  if private.contact_bank_refused(t) or private.contact_bank_refused(t_glued) then
    return 'phrase';
  end if;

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
    -- v10: glued across turns too; an exempt unit is still a hard break (" | ").
    g := btrim(glued, ' ');
    if g <> '' then
      rest_glued := case when rest_glued = '' then g
                         when rest_glued ~ '[a-z]$' and g ~ '^[a-z]' then rest_glued || g
                         else rest_glued || ' ' || g end;
    end if;
  end loop;
  if rest ~ direct or rest_glued ~ direct then
    return 'phrase';
  end if;
  return null;
end;
$$;
revoke execute on function private.contact_rules(text, boolean) from public, anon, authenticated;
