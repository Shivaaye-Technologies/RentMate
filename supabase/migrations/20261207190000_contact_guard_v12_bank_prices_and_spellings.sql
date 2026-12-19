-- Contact-detail guard, version 12 (eighth independent review of 1218fd1). Append-only.
-- Replaces private.contact_window_phone, private.contact_phone_in, private.contact_has_phone and
-- private.contact_rules (version 11); adds private.contact_mask_price_runs, private.contact_split_spoken,
-- private.contact_decode_spoken and private.contact_has_phone_reading. Everything else is unchanged.
-- apps/web/src/contactGuard.ts mirrors every step; the changed regular expressions are its *_SOURCE strings, checked
-- verbatim by apps/web/src/contactGuardV12.test.ts, and supabase/tests/contact_guard_v12.sql sends the shared examples
-- through the real trigger.
--
-- The eighth review found that version 11:
--  * allowed off-platform bank requests ("bank account de do", "transfer to bank account", "ur bank account?",
--    "which bank account should I send to?") and "i need cash payment";
--  * refused price lists with prices ending in 99 ("Options 699, 799, 999 and 1299") and labelled quantities
--    ("Level 98 reached, 76 coins, 543 points, 210 gems"), and "refund to my bank account please";
--  * missed five two-digit groups, halves more than 40 characters apart, single digits split by words, a trailing
--    single digit, and doubled or run-together spoken digits ("ninee eightt …", "nineeightseven…").
-- Version 12:
--  * a bank account named with a request or a transfer is refused; otherwise only one's own account problems, a refund
--    or the app; "need/want cash payment" is refused;
--  * three or more prices in a row (ending 0, 25, 75, 95, 99 or 49) are a price list, never joined into a number;
--    99 and 49 endings count as amounts; more labels and units;
--  * up to five groups in the window; two halves of four or more digits up to 120 characters apart; ten single
--    digits each at most 12 characters apart; a trailing single digit after a group of four or more;
--  * words made only of spoken digits, run together or with doubled letters, are read as digits.
-- Every function is "create or replace": re-running this file is harmless. The stored message is never changed.

create or replace function private.contact_mask_price_runs(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- maskPriceRuns in contactGuard.ts: three or more price-like groups in a row, each apart from the next only by
  -- punctuation, spaces and joining words (at most 16 characters), get "amt" written after them.
  t text := coalesce(p_text, '');
  g_d text[] := '{}';
  g_s int[] := '{}';
  g_e int[] := '{}';
  mark boolean[];
  pos int := 1;
  s int;
  e int;
  d text;
  n int;
  i int;
  j int;
  k int;
  res text := '';
  at int := 1;
begin
  loop
    s := regexp_instr(t, '[0-9]+', pos);
    exit when s is null or s = 0;
    d := regexp_substr(t, '[0-9]+', s);
    e := s + length(d);
    g_d := g_d || d;
    g_s := g_s || s;
    g_e := g_e || e;
    pos := e;
  end loop;
  n := coalesce(cardinality(g_d), 0);
  if n = 0 then return t; end if;
  mark := array_fill(false, array[n]);
  i := 1;
  while i <= n loop
    j := i;
    while j + 1 <= n
          and g_d[j] ~ '^[1-9][0-9]?([0-9]0|25|75|95|99|49)$'
          and g_d[j + 1] ~ '^[1-9][0-9]?([0-9]0|25|75|95|99|49)$'
          and g_s[j + 1] - g_e[j] <= 16
          and substr(t, g_e[j], g_s[j + 1] - g_e[j]) ~ '^([^0-9a-z]|and|or|aur|ya|to|se|then|vs|for|rs|inr|rupees|only)*$' loop
      j := j + 1;
    end loop;
    if j - i >= 2 then
      for k in i .. j loop mark[k] := true; end loop;
    end if;
    i := j + 1;
  end loop;
  -- A round number of thousands is an amount wherever it stands (ROUND_THOUSANDS_SOURCE).
  for k in 1 .. n loop
    if g_d[k] ~ '^[1-9][0-9]{0,2}000$' then mark[k] := true; end if;
  end loop;
  for k in 1 .. n loop
    if mark[k] then
      res := res || substr(t, at, g_e[k] - at) || 'amt';
      at := g_e[k];
    end if;
  end loop;
  return res || substr(t, at);
end;
$$;
revoke execute on function private.contact_mask_price_runs(text) from public, anon, authenticated;

create or replace function private.contact_window_phone(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- windowPhone in contactGuard.ts (v12): up to 5 digit groups within 40 characters are read
  -- together; a single digit never starts a run and may end one that has a group of four or more digits; two halves
  -- of four or more digits are read together up to 120 characters apart. A run is a list, not a number,
  -- when two or more of its groups are amounts or labels, or when it has three or more groups that are all prices.
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
  t text := coalesce(p_text, '');
  g_d text[] := '{}';
  g_s int[] := '{}';
  g_e int[] := '{}';
  g_a boolean[] := '{}';
  g_l boolean[] := '{}';
  g_r boolean[] := '{}';
  labelled boolean;
  before boolean;
  aft text;
  round boolean;
  g_p boolean[] := '{}';
  pos int := 1;
  s int;
  e int;
  d text;
  n int;
  i int;
  j int;
  cnt int;
  digits text;
  amounts int;
  prices int;
  long boolean;
  single boolean;
begin
  loop
    s := regexp_instr(t, '[0-9]+', pos);
    exit when s is null or s = 0;
    d := regexp_substr(t, '[0-9]+', s);
    e := s + length(d);
    g_d := g_d || d;
    g_s := g_s || s;
    g_e := g_e || e;
    -- A currency symbol, unit or label written next to it; or (weaker) an amount's usual ending.
    before := substr(t, greatest(1, s - 12), s - greatest(1, s - 12)) ~ ('([' || cur || ']|(^|[^a-z])(rs|inr|pin|pincode|zip|flat|room|booking|order|table|seat|gate|floor|sector|block|tower|platform|coach|train|bus|hall|screen|pnr|flats|rooms|tables|seats|gates|floors|sectors|blocks|towers|platforms|coaches|trains|buses|halls|screens|house|street|road|lane|plot|apartment|apt|unit|wing|ward|phase|stage|level|levels|bay|stall|stand|counter|token|ticket))[ .:#-]*$');
    aft := substr(t, e, 10);
    labelled := before or aft ~ ('^ ?([' || cur || ']|(rs|inr|rupees?|tokens?|hours?|hrs?|mins?|minutes?|people|persons?|guests?|km|kg|ft|cm|years?|yrs?|days?|nights?|am|pm|amt|kms|sqft|sq ?ft|sq|coins?|points?|pts|gems?|stars?|likes?|views?|followers?|items?|pcs|pieces?|cups?|plates?|tickets?|calories|kcal|percent|marks|runs|wickets|overs|goals|reviews?|ratings?|photos?|pics?|times|secs?|seconds?|weeks?|months?|kids|children|friends)(?![a-z])|/-)');
    round := length(d) >= 3 and d ~ '^([1-9][0-9]?(00|50|99|49)|[1-9][0-9]{0,2}(000|500|999))$';
    -- "explicit" leaves out the "amt" that contact_mask_price_runs wrote (only what the member wrote counts).
    g_l := g_l || (before or (aft ~ ('^ ?([' || cur || ']|(rs|inr|rupees?|tokens?|hours?|hrs?|mins?|minutes?|people|persons?|guests?|km|kg|ft|cm|years?|yrs?|days?|nights?|am|pm|amt|kms|sqft|sq ?ft|sq|coins?|points?|pts|gems?|stars?|likes?|views?|followers?|items?|pcs|pieces?|cups?|plates?|tickets?|calories|kcal|percent|marks|runs|wickets|overs|goals|reviews?|ratings?|photos?|pics?|times|secs?|seconds?|weeks?|months?|kids|children|friends)(?![a-z])|/-)') and left(aft, 3) <> 'amt'));
    g_r := g_r || round;
    g_a := g_a || (labelled or round);
    g_p := g_p || (d ~ '^[1-9][0-9]?([0-9]0|25|75|95|99|49)$');
    pos := e;
  end loop;
  n := coalesce(cardinality(g_d), 0);
  for i in 1 .. n loop
    continue when length(g_d[i]) < 2;
    if i + 1 <= n and length(g_d[i]) >= 4 and length(g_d[i + 1]) >= 4 and g_e[i + 1] - g_s[i] <= 120
       and not g_l[i] and not g_l[i + 1] and not (g_r[i] and g_r[i + 1]) and (g_d[i] || g_d[i + 1]) ~ '^(91|0)?[6-9][0-9]{9}$' then
      return true;
    end if;
    digits := '';
    amounts := 0;
    prices := 0;
    cnt := 0;
    long := false;
    j := i;
    while j <= n and cnt < 5 loop
      exit when g_e[j] - g_s[i] > 40;
      single := length(g_d[j]) < 2;
      if single and not long then
        j := j + 1;
        continue;
      end if;
      digits := digits || g_d[j];
      cnt := cnt + 1;
      if g_a[j] then amounts := amounts + 1; end if;
      if g_p[j] then prices := prices + 1; end if;
      if length(g_d[j]) >= 4 then long := true; end if;
      exit when length(digits) > 12;
      if not (amounts >= 2 or (cnt >= 3 and prices = cnt)) and digits ~ '^(91|0)?[6-9][0-9]{9}$' then
        return true;
      end if;
      exit when single;
      j := j + 1;
    end loop;
  end loop;
  return false;
end;
$$;
revoke execute on function private.contact_window_phone(text) from public, anon, authenticated;

create or replace function private.contact_phone_in(p_text text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- v12: price lists are marked as amounts first (contact_mask_price_runs).
  t0 text := private.contact_mask_price_runs(p_text);
  d text;
  marked text;
  joined text;
  worded text;
  w text := '[ ,.-]+([a-z]{1,8}[ ,.-]+){1,2}';
  cur text := '\u0024\u00a2-\u00a5\u058f\u060b\u07fe-\u07ff\u09f2-\u09f3\u09fb\u0af1\u0bf9\u0e3f\u17db\u20a0-\u20c1\ua838\ufdfc\ufe69\uff04\uffe0-\uffe1\uffe5-\uffe6\U00011fdd-\U00011fe0\U0001e2ff\U0001ecb0';
  -- v11: "#" starts or ends a number only next to a single stray digit (MOBILE_SOURCE, LANDLINE_SOURCE).
  mobile text := '(^|[^0-9#]|(^|[^0-9#])[0-9]#)(\+?9#?1#?|0#?)?[6-9](#?[0-9]){9}([^0-9#]|$|#[0-9]([^0-9#]|$))';
  landline text := '(^|[^0-9#]|(^|[^0-9#])[0-9]#)0#?[1-9](#?[0-9]){9}([^0-9#]|$|#[0-9]([^0-9#]|$))';
begin
  -- v11: the window check (windowPhone) reads digit groups whatever is written between them.
  -- v10 (phoneIn in contactGuard.ts): a currency symbol between two digits separates them; every character but ASCII
  -- letters and digits, currency symbols, + and commas separates digit groups like a space.
  d := regexp_replace(coalesce(t0, ''), '(?<=[0-9]) *[' || cur || ']+ *(?=[0-9])', ' ', 'g');
  d := regexp_replace(d, '[^a-z0-9+, ' || cur || ']', ' ', 'g');
  -- v11: one letter between digits separates them like a space (LETTER_BETWEEN_DIGITS_SOURCE).
  d := regexp_replace(d, '(?<=[0-9])[a-z](?=[0-9])', ' ', 'g');
  marked := regexp_replace(d, '([0-9]{4,}) *, *(?=[0-9]{4,})', '\1#', 'g');
  marked := regexp_replace(marked, '([0-9])([ +]+|,+)(?=[0-9])', '\1#', 'g');
  joined := replace(marked, '#', '');
  worded := regexp_replace(marked, '([0-9](#?[0-9]){3,})' || w || '(?=[0-9](#?[0-9]){3,})', '\1#', 'g');
  worded := regexp_replace(worded, '([0-9](#?[0-9]){2,})' || w || '(?=[0-9](#?[0-9]){5,})', '\1#', 'g');
  worded := regexp_replace(worded, '([0-9](#?[0-9]){5,})' || w || '(?=[0-9](#?[0-9]){2,})', '\1#', 'g');
  return marked ~ mobile
      or worded ~ mobile
      or joined ~ '(\+|(^|[^0-9])00)[0-9]{9,14}'
      or marked ~ landline
      or private.contact_window_phone(t0);
end;
$$;
revoke execute on function private.contact_phone_in(text) from public, anon, authenticated;

create or replace function private.contact_split_spoken(p_token text, p_tight boolean)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- splitSpoken in contactGuard.ts: the token as the digits of the spoken digit words it is made of, or null. Each
  -- step tries the word patterns in order (SPOKEN_LOOSE) and takes the first that matches at the start: greedy, or as
  -- few letters as possible when p_tight. One pattern at a time, because PostgreSQL makes an alternation greedy.
  digit text[] := array['0', '0', '0', '0', '1', '1', '2', '2', '3', '3', '4', '4', '4', '5', '5', '5', '6', '6', '6', '6', '7', '7', '8', '8', '9', '9'];
  pat text[] := array['z+e+r+o+', 's+h+u+n+y+a+', 's+u+n+y+a+', 'o+h+', 'o+n+e+', 'e+k+', 't+w+o+', 'd+o+', 't+h+r+e+e+', 't+e+e+n+', 'f+o+u+r+', 'c+h+a+a+r+', 'c+h+a+r+', 'f+i+v+e+', 'p+a+a+n+c+h+', 'p+a+n+c+h+', 's+i+x+', 'c+h+h+e+', 'c+h+h+a+h+', 'c+h+a+h+', 's+e+v+e+n+', 's+a+a+t+', 'e+i+g+h+t+', 'a+a+t+h+', 'n+i+n+e+', 'n+a+u+'];
  rest text := coalesce(p_token, '');
  res text := '';
  m text;
  k int;
begin
  while rest <> '' loop
    m := null;
    for k in 1 .. cardinality(pat) loop
      m := substring(rest from ('^(' || case when p_tight then replace(pat[k], '+', '+?') else pat[k] end || ')'));
      if m is not null and m <> '' then
        res := case when res = '' then digit[k] else res || ' ' || digit[k] end;
        exit;
      end if;
    end loop;
    if m is null or m = '' then return null; end if;
    rest := substr(rest, length(m) + 1);
  end loop;
  return res;
end;
$$;
revoke execute on function private.contact_split_spoken(text, boolean) from public, anon, authenticated;

create or replace function private.contact_decode_spoken(p_text text)
returns text
language plpgsql
immutable
set search_path = ''
as $$
declare
  -- decodeSpokenTokens in contactGuard.ts: every run of 2 to 80 letters made entirely of spoken digit words, written
  -- together or with letters doubled, becomes those digits separated by spaces; a single canonical digit word stays.
  t text := coalesce(p_text, '');
  res text := '';
  pos int := 1;
  s int;
  tok text;
  dec text;
begin
  loop
    s := regexp_instr(t, '[a-z]+', pos);
    exit when s is null or s = 0;
    tok := regexp_substr(t, '[a-z]+', s);
    res := res || substr(t, pos, s - pos);
    dec := null;
    if length(tok) between 2 and 80 and tok !~ '^(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|chaar|paanch|panch|chhe|chhah|chah|saat|aath|nau)$' then
      dec := coalesce(private.contact_split_spoken(tok, false), private.contact_split_spoken(tok, true));
    end if;
    res := res || coalesce(dec, tok);
    pos := s + length(tok);
  end loop;
  return res || substr(t, pos);
end;
$$;
revoke execute on function private.contact_decode_spoken(text) from public, anon, authenticated;

create or replace function private.contact_has_phone_reading(t text)
returns boolean
language plpgsql
immutable
set search_path = ''
as $$
declare
  sp text;
begin
  -- v12: ten single digits starting 6-9, each at most 12 characters from the next (SINGLE_DIGITS_SOURCE).
  if t ~ ('(^|[^0-9])[6-9](?![0-9])([^0-9]{1,12}[0-9](?![0-9])){9}') then return true; end if;
  if t ~ '[0-9]{11,}'
     or t ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|cha'
             || 'ar|paanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z0-9])[[:space:],.-]*){7,}') then
    return true;
  end if;
  if private.contact_phone_in(t) then return true; end if;
  -- v10: three or more spoken digits in a row; v11: or any spoken digit next to a written one (SPOKEN_RUN_SOURCE,
  -- SPOKEN_NEAR_DIGIT_SOURCE). Every spoken digit word is then read as its digit, also when glued to digits.
  if t ~ ('((^|[^a-z0-9])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|cha'
      || 'ar|paanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z0-9])[ ,.-]*){3,}')
     or t ~ ('(^|[^a-z])(zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|chaar|p'
      || 'aanch|panch|chhe|chhah|chah|saat|aath|nau)(?![a-z])[ ,.-]*[0-9]|[0-9][ ,.-]*(zero|one|two|three|four'
      || '|five|six|seven|eight|nine|oh|shunya|sunya|ek|do|teen|char|chaar|paanch|panch|chhe|chhah|chah|saat|a'
      || 'ath|nau)(?![a-z])') then
    sp := t;
    sp := regexp_replace(sp, '(^|[^a-z])(zero|shunya|sunya|oh)(?![a-z])', '\10', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(one|ek)(?![a-z])', '\11', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(two|do)(?![a-z])', '\12', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(three|teen)(?![a-z])', '\13', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(four|chaar|char)(?![a-z])', '\14', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(five|paanch|panch)(?![a-z])', '\15', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(six|chhe|chhah|chah)(?![a-z])', '\16', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(seven|saat)(?![a-z])', '\17', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(eight|aath)(?![a-z])', '\18', 'g');
    sp := regexp_replace(sp, '(^|[^a-z])(nine|nau)(?![a-z])', '\19', 'g');
    return private.contact_phone_in(sp);
  end if;
  return false;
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
  -- v12: the text, and the reading in which run-together or doubled spoken digit words are digits (hasPhone).
  if private.contact_has_phone_reading(t) then return true; end if;
  dec := private.contact_decode_spoken(t);
  return dec <> t and private.contact_has_phone_reading(dec);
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
  -- v11: "bank account" alone is a weak mention, refused only with a transfer to a person or a request for
  -- someone's account (BANK_SOURCE, BANK_WEAK_SOURCE, BANK_IN_APP_SOURCE, BANK_PERSONAL_SOURCE).
  if (t ~ ('(^|[^a-z0-9])(bank transfer|account number|account no|a/c no|neft|imps|rtgs|ifsc|wire transfer|accou'
      || 'nt transfer)(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])(bank transfer|account number|account no|a/c no|neft|imps|rtgs|ifsc|wire transfer|accou'
      || 'nt transfer)(?![a-z0-9])'))
     and (t !~ ('(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund)(?![a-z0-9])') or t ~ ('(^|[^a-z0-9])((pay|send|transfer|give|deposit|put)( it| the money| money| the amount| amount)? (me|y'
      || 'ou|u|to me|to you)|(to|into|in|on) (my|your|ur|mera|meri|apna|apni) (bank|account|a/c|acc)|(my|your|'
      || 'ur|mera|meri|apna|apni) (bank|account|a/c|acc) (details|number|no|info|pe|par|me|mein)|(share|send|g'
      || 'ive|bhejo|batao|de do|dedo|tell me)( me| us)? (your|ur|my|apna|apni|tera|tumhara|aapka|apka) (bank|a'
      || 'ccount|a/c)|(what''s|whats|what is|kya hai) (your|ur|tera|tumhara|aapka|apka) (bank|account|a/c))(?!'
      || '[a-z0-9])')) then
    return 'phrase';
  end if;
  -- v12: a bank account with a request or a transfer, or with nothing that makes it one's own problem, a refund or
  -- the app (BANK_WEAK_SOURCE, BANK_REQUEST_SOURCE, BANK_BENIGN_SOURCE, BANK_IN_APP_SOURCE).
  if (t ~ ('(^|[^a-z0-9])(bank account|bank details|account details|bank a/c)(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])(bank account|bank details|account details|bank a/c)(?![a-z0-9])'))
     and (t ~ ('(^|[^a-z0-9])((your|ur|yr|tera|teri|tumhara|tumhari|aapka|aapki|apka|apki|apna|apni|his|her|their)( '
      || '[a-z'']+){0,2} (bank|account|a/c)|(bank account|bank details|account details|bank a/c)( [a-z'']+){0,'
      || '2} (de|do|dedo|de do|dena|bhejo|bhej|bhej do|batao|bata do|share|send|chahiye|milega|number|no|detai'
      || 'ls|kya hai|hai kya)|(share|send|give|drop|tell|batao|bhejo|need|want|chahiye|get|provide)( me| us)?('
      || ' the| your| ur| yr| my| a)? (bank account|bank details|account details|bank a/c)|(transfer|send|depo'
      || 'sit|pay|put|bhej|bhejo|daal|dal|wire|move)( [a-z'']+){0,3} (to|into|in|on|me|mein|pe|par)( [a-z'']+)'
      || '{0,2} (bank account|bank a/c|account|a/c)|(bank account|bank a/c|account|a/c)( me| mein| pe| par| ma'
      || 'in)( [a-z'']+){0,2} (transfer|bhej|bhejo|daal|dal|pay|kar|karo|deposit)|(which|what|kaun sa|kaunsa|k'
      || 'onsa|kon sa|kis)( [a-z'']+){0,2} (bank account|bank|account|a/c))(?![a-z0-9])') or t_glued ~ ('(^|[^a-z0-9])((your|ur|yr|tera|teri|tumhara|tumhari|aapka|aapki|apka|apki|apna|apni|his|her|their)( '
      || '[a-z'']+){0,2} (bank|account|a/c)|(bank account|bank details|account details|bank a/c)( [a-z'']+){0,'
      || '2} (de|do|dedo|de do|dena|bhejo|bhej|bhej do|batao|bata do|share|send|chahiye|milega|number|no|detai'
      || 'ls|kya hai|hai kya)|(share|send|give|drop|tell|batao|bhejo|need|want|chahiye|get|provide)( me| us)?('
      || ' the| your| ur| yr| my| a)? (bank account|bank details|account details|bank a/c)|(transfer|send|depo'
      || 'sit|pay|put|bhej|bhejo|daal|dal|wire|move)( [a-z'']+){0,3} (to|into|in|on|me|mein|pe|par)( [a-z'']+)'
      || '{0,2} (bank account|bank a/c|account|a/c)|(bank account|bank a/c|account|a/c)( me| mein| pe| par| ma'
      || 'in)( [a-z'']+){0,2} (transfer|bhej|bhejo|daal|dal|pay|kar|karo|deposit)|(which|what|kaun sa|kaunsa|k'
      || 'onsa|kon sa|kis)( [a-z'']+){0,2} (bank account|bank|account|a/c))(?![a-z0-9])')
          or not (t ~ ('(^|[^a-z0-9])(debited|deducted|charged|blocked|block ho gaya|block hai|frozen|freeze|hacked|failed|d'
      || 'eclined|refund|refunded|refunds|reversed|credited back|wapas|kat gaya|katt gaya|statement|balance|ot'
      || 'p|linked)(?![a-z0-9])') or t ~ ('(^|[^a-z0-9])(app|rentmate|wallet|tokens?|top ?up|recharge|refund)(?![a-z0-9])'))) then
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
