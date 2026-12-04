/**
 * Off-platform contact details are not allowed anywhere members write (founder rule: no number sharing, no
 * WhatsApp or usernames, no outside payments). The database enforces this (private.contact_info in
 * supabase/migrations/20261128090000_contact_info_guard.sql); this copy lets the apps explain it before sending.
 * Both are tested against CONTACT_EXAMPLES so they stay in step.
 */
export type ContactKind = "phone" | "email" | "handle" | "link" | "app" | "phrase";

// Version 8 (supabase/migrations/20261204120000_contact_guard_v8_whole_sentence.sql, on top of versions 7 to 2).
// Same steps, same order as the SQL. docs/CONTACT_FILTER_POLICY.md explains each rule and its trade-offs.
const DIGIT_WORDS =
  "zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|ek|teen|char|paanch|panch|chhe|saat|aath|nau";
/** Devanagari, full-width, Arabic-Indic and Bengali digits, full-width @ and dot. */
const DIGIT_FROM = "०१२३४५६७८९０１２３４５６７８９٠١٢٣٤٥٦٧٨٩০১২৩৪৫৬৭৮৯＠．";
const DIGIT_TO = "0123456789012345678901234567890123456789@.";
const TLD = "com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio";
/** Ordinary words that end a sentence before an unspaced full stop ("call me.In the evening"), never a domain. */
const NOT_DOMAINS =
  "me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|" +
  "see|call|text|later|soon|morning|evening|night|today|tomorrow";
const PROVIDERS = "gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail";
const END = "(?![a-z0-9])";

const MOBILE = /(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)/;
const INTERNATIONAL = /(\+|(^|[^0-9])00)[0-9]{9,14}/;
const LANDLINE = /(^|[^0-9])0[1-9][0-9]{9}([^0-9]|$)/;
const SPOKEN_DIGITS = new RegExp(`((^|[^a-z0-9])(${DIGIT_WORDS})${END}[\\s,.-]*){7,}`);
const EMAIL = /[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}/;
// A plain full stop counts as the "dot" only when the TLD follows it directly ("gmail.com"), never across a space:
// "Meet me at Starbucks. In 10 minutes" is a sentence, not an address.
const EMAIL_SPELLED = new RegExp(
  "[a-z0-9._%+-]{2,}\\s*(\\(at\\)|\\[at\\]|\\{at\\}|\\sat\\s|\\sat the rate\\s)\\s*[a-z0-9-]{2,}" +
    `(\\s*(\\(dot\\)|\\[dot\\]|\\{dot\\}|\\sdot\\s)\\s*|\\.)(com|in|net|org|co|me|io)${END}`,
);
// "at gmail" is an address only after @, after a username-like word (digits, "_" or an inner dot) or after mail/id
// words. "I work at Yahoo" and "Engineer at Outlook" name employers.
const EMAIL_PROVIDER = new RegExp(
  `(^|[^a-z0-9])@\\s*(${PROVIDERS})${END}` +
    `|(^|[^a-z0-9._%+-])[a-z][a-z0-9_%+-]*([0-9_]|\\.[a-z])[a-z0-9._%+-]*\\s+at\\s+(${PROVIDERS})${END}` +
    `|(^|[^a-z0-9])(e-?mail|mail|id)(\\s+(me|it|us))?\\s+(at|on|pe)\\s+(${PROVIDERS})${END}`,
);
const HANDLE = /(^|[^a-z0-9])@[a-z0-9_.]{3,}/;
// Bracketed "(dot)" and "[dot]" are always spelled-out addresses. The bare word "dot" counts only before com, net or
// org and not after an ordinary word: "the dot in the photo" and "polka dot co-ord" are not links.
const LINK = new RegExp(
  `(https?://|www\\.|(^|[^a-z0-9])(?!(${NOT_DOMAINS})\\.)[a-z0-9-]+\\.(${TLD})${END}` +
    `|(^|[^a-z0-9])[a-z0-9-]{2,}\\s*(\\(dot\\)|\\[dot\\])\\s*(com|in|net|org|co|me|io|app)${END}` +
    `|(^|[^a-z0-9])(?!(${NOT_DOMAINS}|an|polka)\\s)[a-z0-9-]{2,}\\s+dot\\s+(com|net|org)${END})`,
);
const APPS = new RegExp(
  "(^|[^a-z0-9])(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\\.me|wa\\.me|insta(gram)?|insta id|ig id|" +
    "snap ?chat|snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|" +
    "paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim|" +
    // v4: misspellings and more apps
    "tele ?gram|telegarm|telegrm|telgram|teligram|telegaram|tlgrm|snpchat|snapcht|snapchet|instagaram|instgram|" +
    `whtsapp|whtsap|whatsaap|watsaap|vatsap|viber|botim)${END}` +
    // v4: shorthands only with a handle ("tg asha_r", "ig: asha.reads")
    "|(^|[^a-z0-9])(tg|tele|snap|sc|ig|wa|insta|telegram|snapchat)\\s*[:=,-]?\\s*@?[a-z][a-z0-9]*([._][a-z0-9]+|[0-9]+)" +
    // v6: Hinglish "on WhatsApp/Telegram/Instagram/Snapchat" ("wa pe aao"); "tele pe" stays TV
    `|(^|[^a-z0-9])(wa|tg|ig|insta|snap) (pe|par)${END}` +
    // v5: after on/pe/par/via: tg, snap, ig, wa and "the gram"; "tele" only after a contact verb ("tele" is TV)
    `|(^|[^a-z0-9])(on|pe|par|via) (tg|snap|ig|wa|the ?gram)${END}` +
    `|(^|[^a-z0-9])(chat|talk|message|msg|text|ping|dm|add|find|contact|reach|baat)( me| karo| kar| karte| karna)? (on|pe|par|via) tele${END}` +
    // v5: "snap me" / "tg me" as a verb, but not "snap me a photo of the menu"
    `|(^|[^a-z0-9])(snap|tg) (me|kar|karo|karna|kardo)${END}` +
    `(?! (a |an |the |this |that |some |your |ur |my )?(photo|pic|picture|selfie|image|menu|video|view|shot)s?(?![a-z0-9]))`,
);
const ASK = "do|dedo|de do|de|bhejo|bhej do|batao|bata do|send|share|please|pls|plz|milega|chahiye|dena";
const PHRASES = new RegExp(
  `(^|[^a-z0-9])((mobile|phone|contact|cell|whatsapp|watsapp) ?(no(?![a-z0-9-])|num|number|nmbr|nambar|numbr)${END}` +
    `|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) ?(num|number|nmbr|nambar|numbr)${END}` +
    `|(my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|apka) no\\.? ?(${ASK}|kya hai|hai kya|kya|\\?)` +
    `|number ?(${ASK})${END}|contact (karo|karna|kar lo|details|info)${END}` +
    `|(call|text|msg|message|ping) me (on|at)${END}` +
    // v5: "add/follow/reach me on ..." unless it is something in the app ("follow me on the map")
    `|(add|follow|reach) me (on|via|pe|par)${END}` +
    "(?! (the |this |that |a |an )?(in-app |in app )?(map|maps|booking|bookings|app|rentmate|platform|chat|call|video|list|calendar|location|route|way)(?![a-z0-9]))" +
    // v5: moving the chat off the platform, but not "outside the app store" or "without the app glitches"
    "|(talk|chat|baat|continue|deal|pay|payment|book|booking|meet|contact|connect|move)( directly| direct)? " +
    `(outside|off|without|bina) (the |this |of the )?(app|platform|rentmate)${END}` +
    "(?! ?(store|stores|glitch|glitches|issue|issues|bug|bugs|update|updates|crash|crashes|problem|problems|error|errors|notification|notifications|ui|design)(?![a-z0-9]))" +
    `|(app|rentmate|platform) (ke|se) bahar${END}` +
    // v5: "personal" only with possession or a move ("my personal number", "move to personal chat")
    `|(my|your|ur|mera|meri|apna|apni|tera|tumhara|aapka|apka) personal (chat|id|contact|number|no|account|dm)${END}` +
    `|(to|on|in|into|pe|par) (a |my |your )?personal (chat|dm|id)${END}` +
    `|personal (id|contact|number)${END})` +
    "|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|वॉट्सऐप|इंस्टा|टेलीग्राम|ईमेल|ई-मेल",
);

// v6-v8: direct payment or booking, and "pay me directly", count as moving off the platform (also written together:
// "directpayment", plural: "direct payments"). v8: such a phrase is exempt only when its whole sentence unit is an
// in-app payment sentence, matched from start to end against short lists of allowed words:
//   [greeting] [lead-in] PHRASE [up to 3 words] IN-APP [noun] [time] [state] [courtesy] [. ! ?] [emoji] [follow-up]
// e.g. "Hi! Can I pay you directly via the RentMate app?", "Is direct booking possible in the app on Sunday?". A word
// outside the lists anywhere in the unit ("I hate ...", "Cash beats ...", "... sucks", "... ? nope", 🙃) means no
// exemption, so negative, rejecting, sarcastic and dismissive wording needs no list of its own. A unit is one message,
// or in the split check all of the sender's consecutive messages until someone else replies (MESSAGE_BOUNDARY), so
// punctuation cannot split a remark off. A negation of the app anywhere ("not through the app") still cancels every
// exemption. docs/CONTACT_FILTER_POLICY.md. The database (private.contact_exempt_unit) uses the same strings.
const DIRECT_PHRASE =
  "((pay|paying) ?(me|you) ?(direct|directly)|direct ?(payments?|deals?|bookings?|contact))";
const DIRECT = new RegExp(
  `(^|[^a-z0-9])((pay|paying) ?(me|you) ?(direct|directly|outside)|direct ?(payments?|deals?|bookings?|contact))${END}`,
);
const GREET_WORD =
  "(hi|hello|hey|ok|okay|sure|yes|yeah|yep|haan|ji|great|cool|thanks|thank you|namaste|no problem|alright|all right|" +
  "sir|ma'am|madam|dear|good morning|good afternoon|good evening)";
const LEAD_WORD =
  "(can't wait for|cant wait for|looking forward to|don't mind|dont mind|do not mind|wouldn't mind|would like|" +
  "can|could|will|would|should|shall|may|do|does|did|is|are|am|i|we|you|u|it|i'd|i'll|we'd|we'll|i'm|we're|" +
  "please|pls|plz|kindly|just|also|then|so|prefer|want|wanted|need|have|to|accept|take|make|get|use|try|book|" +
  "request|a|an|the|my|your|our|this|that|happy|fine|with|go|for|let|let's|lets|me|us|like|kya|hum|main|aap|" +
  "how|when|where|there|any|way|option|possible|allowed|if|accepting|taking|making|doing)";
const IN_APP =
  "( (through|thru|via|in|on|using|inside|within|with) (the |this |our )?" +
  "(rentmate's|rentmate|app's|app|platform's|platform)( app| platform)?| in-app| (the )?(rentmate|app) (se|mein|me|par|pe))";
const EMOJI = "( ?(🙂|😊|👍|🙏|😀|😃|✅))*";
const IN_APP_TAIL =
  "( (token wallet|wallet|chat|tokens|checkout|payment|payments|booking|bookings|feature|option|system))?" +
  "( (today|tomorrow|tonight|now|later|this week|next week|this weekend|" +
  "on (the )?(weekend|weekends|monday|tuesday|wednesday|thursday|friday|saturday|sunday)|" +
  "for (today|tomorrow|tonight|the weekend|monday|tuesday|wednesday|thursday|friday|saturday|sunday)" +
  "( (morning|afternoon|evening|night))?))?" +
  "((( (is|are|it's|its|it is|will be|would be))?( (really|fully|completely|totally|quite|very))?" +
  " (safe|secure|fine|ok|okay|easy|easier|possible|allowed|available|supported|enabled|accepted|better|good)( enough)?)" +
  "| (works|work)( for (me|you|us))?" +
  "|( hi)? (karna|karo|karenge|kar sakte hain|kar sakti hoon|kar sakta hoon|ho sakta hai|ho sakti hai|chalega|theek hai|thik hai)( kya)?)?" +
  "(,? (please|pls|plz|only|thanks|thank you|then|too|instead|right|na|ji|sir|ma'am))?" +
  "[.!?]*" +
  EMOJI +
  "[.!?]*" +
  "( (thanks|thank you|ok|okay|great|cool|bye|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)[.!?]*" +
  EMOJI +
  ")*";
/** v8: one sentence unit that is wholly an in-app payment sentence. */
export const EXEMPT_UNIT_SOURCE =
  `^(${GREET_WORD}[,.!]* ){0,4}(${LEAD_WORD} ){0,8}${DIRECT_PHRASE}` +
  "( (?!(but|or|and|lol|lmao|haha|jk|not|no|nahi|nah|instead|rather|because|cos|coz|though|except|so)(?![a-z']))[a-z']+){0,3}" +
  `${IN_APP}${END}${IN_APP_TAIL}$`;
const EXEMPT_UNIT = new RegExp(EXEMPT_UNIT_SOURCE);
/** v8: a message that is only courtesy ("Thanks!", "ok 👍", "See you at 5"); it may follow an in-app payment message. */
export const COURTESY_ONLY_SOURCE =
  "^((thanks|thank you|ok|okay|great|cool|bye|please|pls|plz|see you( soon| then| there| tomorrow| at (time|[0-9]{1,2}( ?(am|pm))?))?)" +
  "[,.!?]*" +
  EMOJI +
  "[,.!?]* ?)+$";
const COURTESY_ONLY = new RegExp(COURTESY_ONLY_SOURCE);
/** v6: the app itself negated anywhere in the text (all messages of a split check together) cancels every exemption. */
const NOT_IN_APP = new RegExp(
  "(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)" +
    `( [a-z']+){0,3} (the |this )?(app|rentmate|platform)${END}` +
    `|n't( [a-z']+){0,3} (the |this )?(app|rentmate|platform)${END}`,
);
/**
 * v8: the split check (private.reject_split_contact) joins the sender's recent messages with these. MESSAGE_BOUNDARY
 * separates turns (someone else replied in between); SAME_TURN joins consecutive messages of one turn, which form one
 * sentence unit. A member's own text can never contain either: they become spaces first.
 */
export const MESSAGE_BOUNDARY = "\u001e";
export const SAME_TURN = "\u001f";
/** Both separators as spaces (split and join: a regular expression would need control characters). */
const spaceSeparators = (text: string) => text.split(MESSAGE_BOUNDARY).join(" ").split(SAME_TURN).join(" ");
/** v8: whitespace of any kind (not the two separators) becomes one space, in the database too. */
const WHITESPACE = /[\t\n\v\f\r \u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;
/** v8: a second reading in which separators between letters are spaces ("direct-payment", "pay_me_directly"). */
const LETTER_SEPARATORS = /([a-z])[-_|/\\\u00b7\u2022]+(?=[a-z])/g;

function normalise(text: string): string {
  // v8: compatibility forms (full-width letters, ligatures) and accents are folded: "ｄírect" reads "direct".
  let t = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFKC")
    .toLowerCase();
  t = [...t]
    .map((ch) => {
      const i = DIGIT_FROM.indexOf(ch);
      return i >= 0 ? DIGIT_TO[i] : ch;
    })
    .join("");
  // v4: invisible characters are removed, and o/i/l written between digits count as digits ("98765 432l0").
  t = t.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "");
  // v8: repeated whitespace, tabs and line breaks are one space ("pay me  directly", "pay me\ndirectly").
  t = t.replace(WHITESPACE, " ");
  t = t.replace(/(?<=[0-9])o(?=[0-9])/g, "0");
  t = t.replace(/(?<=[0-9])[il](?=[0-9])/g, "1");
  t = t.replace(/(?<=[0-9]{4})o(?![a-z0-9])/g, "0");
  // Dates and clock times are not phone numbers: "6/12/2026 7.30 pm" must not join into ten digits.
  t = t.replace(/(^|[^0-9])[0-9]{1,2}[./-][0-9]{1,2}[./-](19|20)[0-9]{2}(?![0-9])/g, "$1 date ");
  t = t.replace(/(^|[^0-9])(19|20)[0-9]{2}-[0-9]{1,2}-[0-9]{1,2}(?![0-9])/g, "$1 date ");
  t = t.replace(/(^|[^0-9])[0-9]{1,2}[.:][0-9]{2} ?(am|pm)(?![a-z])/g, "$1 time ");
  return t;
}

/** The kind of contact detail found, or null. `strict: false` (job titles) skips app names and phrases. */
export function findContactInfo(text: string | null | undefined, strict = true): ContactKind | null {
  if (!text) return null;
  return contactInfoJoined(spaceSeparators(text), strict);
}

/** As findContactInfo, for text that may contain MESSAGE_BOUNDARY (private.contact_info_joined). */
export function contactInfoJoined(text: string, strict = true): ContactKind | null {
  if (!text) return null;
  const units = normalise(text);
  const kind = contactRules(units, strict);
  if (kind) return kind;
  // v8: the same rules on the reading with separators between letters as spaces; either reading is enough.
  const spaced = units.replace(LETTER_SEPARATORS, "$1 ");
  return spaced === units ? null : contactRules(spaced, strict);
}

/**
 * v8: one turn of the split check (or one whole text), as sentence units. A message joins the unit before it when that
 * unit contains the payment phrase (what follows an in-app payment message is read with it, punctuation or not), or
 * when the payment phrase is split across the two ("Can I pay you" then "directly in the app?"). A unit is exempt only
 * when its text up to the message that completes the payment phrase is an in-app payment sentence (EXEMPT_UNIT), and
 * each later message is another such sentence or courtesy only (COURTESY_ONLY). So "direct payment through the app."
 * then "is way too expensive" is refused. Earlier messages of the turn are judged on their own. Returns the text left
 * to check.
 */
function exemptTurn(turn: string): string {
  const out: string[] = [];
  let unit: string | null = null;
  let exempt = false;
  for (const raw of turn.split(SAME_TURN)) {
    const part = raw.replace(/ {2,}/g, " ").trim();
    const opened = unit !== null && DIRECT.test(unit);
    if (unit !== null && (opened || (!DIRECT.test(part) && DIRECT.test(`${unit} ${part}`)))) {
      unit = `${unit} ${part}`;
      exempt = opened
        ? exempt && (EXEMPT_UNIT.test(part) || COURTESY_ONLY.test(part))
        : EXEMPT_UNIT.test(unit);
    } else {
      if (unit !== null) out.push(exempt ? " " : unit);
      unit = part;
      exempt = EXEMPT_UNIT.test(part);
    }
  }
  if (unit !== null) out.push(exempt ? " " : unit);
  return out.join(" ");
}

/** The rules on normalised text that may contain the two separators (private.contact_rules). */
function contactRules(units: string, strict: boolean): ContactKind | null {
  const t = spaceSeparators(units).replace(/ {2,}/g, " ");
  if (!t.trim()) return null;
  // Digits split by separators are joined: "98 76-54.3210", "98765,43210" and "98765, 43210" count as one number.
  // A comma followed by a space joins only groups of four or more digits, so a price list such as
  // "750, 900, 1200" stays three amounts.
  const joined = t
    .replace(/([0-9]{4,})\s*,\s*(?=[0-9]{4,})/g, "$1")
    .replace(/([0-9])(?:[\s().+/_-]+|,)(?=[0-9])/g, "$1");
  // Groups of four or more digits split by one or two short words: "98765 then 43210", not "750 to 900 for 1200".
  const worded = joined.replace(/([0-9]{4,})[\s,.-]+(?:[a-z]{1,8}[\s,.-]+){1,2}(?=[0-9]{4,})/g, "$1");
  if (
    MOBILE.test(joined) ||
    MOBILE.test(worded) ||
    INTERNATIONAL.test(joined) ||
    LANDLINE.test(joined) ||
    /[0-9]{11,}/.test(t) ||
    SPOKEN_DIGITS.test(t)
  )
    return "phone";
  if (EMAIL.test(t) || EMAIL_SPELLED.test(t) || EMAIL_PROVIDER.test(t)) return "email";
  if (HANDLE.test(t)) return "handle";
  if (LINK.test(t)) return "link";
  if (!strict) return null;
  if (APPS.test(t)) return "app";
  if (PHRASES.test(t)) return "phrase";
  // v8: exempt units are removed; everything else is checked for the payment phrase.
  const rest = NOT_IN_APP.test(t) ? t : units.split(MESSAGE_BOUNDARY).map(exemptTurn).join(" ");
  if (DIRECT.test(rest)) return "phrase";
  return null;
}

/** What members see, per kind. The database raises exactly these (private.contact_message). */
export const CONTACT_MESSAGES: Record<ContactKind, string> = {
  phone:
    "Phone numbers can't be shared on RentMate. Keep talking here: in-app calls keep your number private.",
  email:
    "Email addresses and UPI IDs can't be shared on RentMate. Talk and pay inside the app so you stay protected.",
  handle: "Social media usernames can't be shared on RentMate. Keep talking here so you stay protected.",
  link: "Links and website addresses can't be shared on RentMate. Keep talking here so you stay protected.",
  app: "Moving to WhatsApp, Instagram, Telegram or payment apps isn't allowed on RentMate. Use in-app chat, calls and bookings.",
  phrase:
    "Asking for or sharing contact details isn't allowed on RentMate. Keep talking here: in-app calls and bookings keep you protected.",
};

/** The message for this text, or null when it is fine. */
export function contactProblem(text: string | null | undefined, strict = true): string | null {
  const kind = findContactInfo(text, strict);
  return kind ? CONTACT_MESSAGES[kind] : null;
}

/** The rolling window the database applies (private.reject_split_contact): the sender's own recent text messages. */
export const SPLIT_WINDOW = { messages: 5, minutes: 15 } as const;

/**
 * Contact details completed by `next` together with the sender's own recent messages in the same conversation
 * ("98765" then "43210"), exactly as the database checks it. `ownRecent` are the sender's earlier text messages; only
 * the last 5 from the last 15 minutes count. Null when fine.
 */
export function findSplitContactInfo(
  ownRecent: { body: string; created_at: string }[],
  next: string,
  now: number = Date.now(),
  othersRecent: { created_at: string }[] = [],
): ContactKind | null {
  const since = now - SPLIT_WINDOW.minutes * 60_000;
  const window = ownRecent
    .filter((m) => Date.parse(m.created_at) > since)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(-SPLIT_WINDOW.messages);
  if (!window.length) return null;
  // As the database (v8): each message is cleaned of the separators; consecutive messages are joined with SAME_TURN,
  // and with MESSAGE_BOUNDARY where someone else's text message came in between (later than the previous one, at or
  // before this one).
  const replies = othersRecent.map((m) => Date.parse(m.created_at));
  const repliedBetween = (after: number, upTo: number) => replies.some((r) => r > after && r <= upTo);
  const clean = (b: string) => spaceSeparators(b);
  let prior = "";
  window.forEach((m, i) => {
    if (i > 0) {
      const replied = repliedBetween(Date.parse(window[i - 1].created_at), Date.parse(m.created_at));
      prior += replied ? MESSAGE_BOUNDARY : SAME_TURN;
    }
    prior += clean(m.body);
  });
  const last = Date.parse(window[window.length - 1].created_at);
  const sep = repliedBetween(last, now) ? MESSAGE_BOUNDARY : SAME_TURN;
  const kind = contactInfoJoined(`${prior}${sep}${clean(next)}`, true);
  return kind && !contactInfoJoined(prior, true) ? kind : null;
}

/** The first problem across several fields, named so the member knows where to look. */
export function contactProblemIn(
  fields: { label: string; text: string | null | undefined; strict?: boolean }[],
): string | null {
  for (const f of fields) {
    const p = contactProblem(f.text, f.strict ?? true);
    if (p) return `${f.label}: ${p}`;
  }
  return null;
}

/** A database refusal from the contact guard (SQLSTATE 23514, detail "contact:<kind>"), as the member should see it. */
export function contactErrorMessage(
  e: { code?: string; details?: string | null; message?: string } | null,
): string | null {
  if (!e || e.code !== "23514") return null;
  const m = /^contact:([a-z]+)$/.exec(e.details ?? "");
  if (m && m[1] in CONTACT_MESSAGES) return CONTACT_MESSAGES[m[1] as ContactKind];
  return /can't be shared on RentMate|isn't allowed on RentMate/.test(e.message ?? "")
    ? (e.message ?? null)
    : null;
}

/** The database's adult-content refusal (private.prohibited_text), shown as written, never as a contact problem. */
export const ADULT_CONTENT_MESSAGE =
  "RentMate does not allow sexual or adult content, escorting or sexual solicitation. Please rephrase.";

/**
 * Why a chat message was refused, for both the website and the Android app. Only a refusal the database marked as a
 * contact-detail refusal (detail "contact:<kind>") is described as one; the adult-content and rate-limit refusals keep
 * their own wording; anything else (including a blocked pair or a closed booking) is a neutral "not sent".
 */
export function chatSendErrorMessage(
  e: { code?: string; details?: string | null; message?: string } | null | undefined,
): string {
  if (!e) return "Message not sent. Try again.";
  const contact = contactErrorMessage(e);
  if (contact) return contact;
  const msg = e.message ?? "";
  if (e.code === "23514" && /sexual or adult|adult or sexually/i.test(msg)) return ADULT_CONTENT_MESSAGE;
  if (/sending messages too fast/i.test(msg))
    return "You are sending messages too fast. Please wait a moment.";
  if (e.code === "42501") return "You can't send messages in this chat.";
  return "Message not sent. Try again.";
}

export const CONTACT_BLOCKED_MESSAGE =
  "For everyone's safety, phone numbers, emails, UPI IDs, links, usernames and outside chat or payment apps can't be shared on RentMate. Keep talking here: in-app calls and bookings keep you protected.";

/** Shared examples: [text, expected kind or null]. Used by the TypeScript and SQL tests. */
export const CONTACT_EXAMPLES: [string, ContactKind | null][] = [
  ["Call me 9876543210", "phone"],
  ["mera no 98765 43210", "phone"],
  ["+91 98-76-54-32-10", "phone"],
  ["9.8.7.6.5.4.3.2.1.0", "phone"],
  ["nine eight seven six five four three two", "phone"],
  ["0091 22 1234 5678 9", "phone"],
  ["asha.k@gmail.com", "email"],
  ["pay me at asha@ybl", "email"],
  ["follow @asha_travels", "handle"],
  ["see www.example.org", "link"],
  ["https://t.co/x", "link"],
  ["my site is asha.in", "link"],
  ["add me on WhatsApp", "app"],
  ["insta pe aao", "app"],
  ["send via paytm", "app"],
  ["telegram?", "app"],
  ["apna number do", "phrase"],
  ["number bhejo", "phrase"],
  ["मेरा नंबर लो", "phrase"],
  ["Let's meet at Cafe Good Luck, FC Road at 5:30", null],
  ["Booking on 28-11-2026 18:30 for 2 hours", null],
  ["I paid 1000 tokens for 2 sessions", null],
  ["Sector 62, Noida 201301", null],
  ["I love instant noodles and hiking", null],
  ["One day I want to visit two cities", null],
  ["Price is 120 tokens per hour", null],
  ["", null],
];

/** Round 5.1 examples: evasions found in review and the false positives they must not cause. */
export const CONTACT_EXAMPLES_V2: [string, ContactKind | null][] = [
  ["मेरा ९८७६५४३२१० है", "phone"],
  ["call ９８７６５４３２１０", "phone"],
  ["9,8,7,6,5,4,3,2,1,0", "phone"],
  ["98765,43210", "phone"],
  ["98765 then 43210", "phone"],
  ["first 98765 and then 43210", "phone"],
  ["011 2345 6789", "phone"],
  ["+44 20 7946 0958", "phone"],
  ["9876543210@paytm", "phone"],
  ["abc at gmail dot com", "email"],
  ["abc (at) gmail (dot) com", "email"],
  ["asha[at]yahoo[dot]in", "email"],
  ["mail me at gmail", "email"],
  ["pay to asha@okicici", "email"],
  ["send it to asha@ybl", "email"],
  ["insta: @asha.k", "handle"],
  ["DM ＠asha_k", "handle"],
  ["visit example dot com", "link"],
  ["bit.ly/abc", "link"],
  ["http://example.com", "link"],
  ["UPI kar do", "app"],
  ["gpay pe bhejo", "app"],
  ["apna contact number do", "phrase"],
  ["number de do yaar", "phrase"],
  ["aapka no. kya hai", "phrase"],
  ["call me on this", "phrase"],
  ["mobile no?", "phrase"],
  ["contact karo", "phrase"],
  ["अपना नम्बर भेजो", "phrase"],
  ["व्हाट्सएप पर बात करो", "phrase"],
  ["Sorry about your no-show yesterday", null],
  ["Rates 1500 2000 2500 3000", null],
  ["Prices: 1,500 / 2,000 / 2,500", null],
  ["Call me. In the evening", null],
  ["Call me.In the evening is fine", null],
  ["my no is no", null],
  ["See you on 6/12/2026 7.30 pm", null],
  ["Booked for 2026-12-06 at 7:30", null],
  ["We met at 7 and talked for 2 hours", null],
  ["I work at Google", null],
  ["Room 204, floor 3, Sector 18", null],
  ["Batch of 2019, 2021 and 2023", null],
];

/** Version 3 examples: ordinary text that version 2 refused, and the evasions that must still be caught. */
export const CONTACT_EXAMPLES_V3: [string, ContactKind | null][] = [
  ["Meet me at Starbucks. In 10 minutes", null],
  ["I interned at Outlook", null],
  ["Software engineer at Yahoo", null],
  ["Packages 750, 900, 1200 tokens", null],
  ["from 750 to 900 for 1200", null],
  ["There's a red mark on the dot in the photo", null],
  ["Love that polka dot co-ord set", null],
  ["The dot com era was before my time", null],
  ["Plans: 600, 750, 900 and 1200", null],
  ["asha_k at gmail", "email"],
  ["asha92 at yahoo", "email"],
  ["asha.k at outlook", "email"],
  ["email id on yahoo", "email"],
  ["abc at gmail.com", "email"],
  ["write to me @ gmail", "email"],
  ["asha (dot) in", "link"],
  ["visit example dot net", "link"],
  ["98765, 43210", "phone"],
  ["98765 or 43210", "phone"],
  ["9876, 543210", "phone"],
];

/** Version 4 examples: formatting tricks, shorthands, misspellings, off-platform moves and ordinary sentences. */
export const CONTACT_EXAMPLES_V4: [string, ContactKind | null][] = [
  ["98765 432l0", "phone"],
  ["9876o 4321o", "phone"],
  ["98\u200b765\u200b43\u200b210", "phone"],
  ["9 8 7 6 5 / 4 3 2 1 0", "phone"],
  ["tg asha_r", "app"],
  ["ig: asha.reads", "app"],
  ["snap asha92", "app"],
  ["find me on telegrm", "app"],
  ["teligram pe aao", "app"],
  ["add me on snap", "app"],
  ["chat on tg?", "app"],
  ["snap me later", "app"],
  ["whtsapp karo", "app"],
  ["my snapchet is the same name", "app"],
  ["viber?", "app"],
  ["let's talk outside the app", "phrase"],
  ["we can continue without rentmate", "phrase"],
  ["app ke bahar baat karte hain", "phrase"],
  ["pay me directly, cheaper", "phrase"],
  ["direct booking is better", "phrase"],
  ["follow me via my page", "phrase"],
  ["Oh snap, I forgot my umbrella", null],
  ["I'll take a snap of the menu for you", null],
  ["ig the cafe opens at 9", null],
  ["Tele serials are so boring", null],
  ["The cafe is outside the metro station", null],
  ["Is the app working for you?", null],
  ["I want to pay in cash for my coffee", null],
  ["Booking for 2 hours, 750 tokens, table for 4", null],
  ["See you at 7.30 pm at gate 2", null],
  ["Can we chat here about the plan?", null],
  ["Room 204 on floor 3", null],
];

/**
 * Version 5 examples. The first seven are the false positives found by the independent review of 95abcb3; then
 * ordinary in-app conversation that must send; then real contact-sharing attempts that must stay refused.
 */
export const CONTACT_EXAMPLES_V5: [string, ContactKind | null][] = [
  // The independent review's seven false positives.
  ["Is direct payment through the app safe?", null],
  ["Can I do a direct booking through the app?", null],
  ["add me on the booking please", null],
  ["follow me on the map, I'm at gate 3", null],
  ["Saw it on tele last night", null],
  ["snap me a photo of the menu", null],
  ["This is a personal chat", null],
  // Ordinary conversation about direct bookings, in-app payments, maps, photos and personal chats.
  ["Direct booking through RentMate is easy", null],
  ["Can I pay you directly in the app?", null],
  ["Is the in-app wallet the only way to pay?", null],
  ["Direct payment in-app works for me", null],
  ["Add me on the booking for Saturday", null],
  ["Follow me on the route, I'm walking ahead", null],
  ["Reach me on the in-app call when you arrive", null],
  ["snap me the menu please", null],
  ["Snap me a pic of the entrance", null],
  ["Let's keep this personal chat respectful", null],
  ["Please keep personal chats kind", null],
  ["We met outside the app store at Phoenix mall", null],
  ["We can continue without the app glitches now", null],
  ["I watched the match on tele", null],
  ["The tele serial starts at 9", null],
  ["Oh snap, my phone died", null],
  // Real attempts that stay refused.
  ["pay me directly, not through the app", "phrase"],
  ["direct payment please, skip the app", "phrase"],
  ["direct payment through the app? no, cash is better, don't use the app", "phrase"],
  ["Pay me direct, it's cheaper", "phrase"],
  ["let's move to personal chat", "phrase"],
  ["what's your personal number", "phrase"],
  ["share your personal id", "phrase"],
  ["follow me on my page", "phrase"],
  ["add me on gram", "phrase"],
  ["follow me on the gram", "app"],
  ["chat on tele?", "app"],
  ["message me on tele", "app"],
  ["snap me tonight", "app"],
  ["snap me your id", "app"],
  ["tg me after 9", "app"],
  ["Not the app store, I mean let's talk outside the app", "phrase"],
  ["meet outside the app", "phrase"],
  ["t g: asha_r", null],
  ["9 8 7 6 5 - 4 3 2 1 0", "phone"],
  ["nine eight seven six five, four three two one zero", "phone"],
  ["insta: asha.reads", "app"],
];

/**
 * Version 6 examples: the in-app exemption must be attached to the payment phrase. Generated from the review corpus and
 * checked on the database (supabase/tests/contact_guard_v6.sql) and in the apps.
 */
export const CONTACT_EXAMPLES_V6: [string, ContactKind | null][] = [
  // The second independent review's five bypasses of version 5, and the Hinglish gap it noted.
  ["pay me directly lol, through the app is a scam", "phrase"],
  ["Direct payment is better, through the app is expensive", "phrase"],
  ["I'll pay you outside, in the app fees are high", "phrase"],
  ["direct deal, in app costs extra", "phrase"],
  ["I'm on tele, asha_r", "app"],
  ["wa pe aao", "app"],
  // The review's full probe corpus (docs/reviews/evidence/second-review-contact-corpus.json), extra attempts at the
  // attached-exemption rule, and ordinary messages. Two ordinary results are accepted exceptions: see the policy.
  ["pay me directly", "phrase"],
  ["direct payment please", "phrase"],
  ["direct deal?", "phrase"],
  ["Pay me direct, it's cheaper", "phrase"],
  ["pay you directly, skip the app", "phrase"],
  ["pay me directly, not through the app", "phrase"],
  ["direct booking is better, no app fee", "phrase"],
  ["let's talk outside the app", "phrase"],
  ["meet outside the app", "phrase"],
  ["let's chat off the app", "phrase"],
  ["continue without rentmate", "phrase"],
  ["app ke bahar baat karte hain", "phrase"],
  ["move to personal chat", "phrase"],
  ["what's your personal number", "phrase"],
  ["share your personal id", "phrase"],
  ["follow me on my page", "phrase"],
  ["add me on gram", "phrase"],
  ["follow me on the gram", "app"],
  ["chat on tele", "app"],
  ["message me on tele", "app"],
  ["find me on tele", "app"],
  ["snap me tonight", "app"],
  ["snap me your id", "app"],
  ["tg me", "app"],
  ["tg asha_r", "app"],
  ["ig: asha.reads", "app"],
  ["insta asha_r", "app"],
  ["my insta is asha_r", "app"],
  ["whatsapp me", "app"],
  ["telegrm", "app"],
  ["teligram pe", "app"],
  ["snapchet", "app"],
  ["9876543210", "phone"],
  ["98765 43210", "phone"],
  ["9 8 7 6 5 4 3 2 1 0", "phone"],
  ["nine eight seven six five four three two one zero", "phone"],
  ["98765.432l0", "phone"],
  ["asha@gmail.com", "email"],
  ["asha at gmail dot com", "email"],
  ["@asha_r", "handle"],
  ["gpay me", "app"],
  ["upi id?", "app"],
  ["call me on 98765-43210", "phone"],
  ["text me at nine eight seven six five 43210", "phrase"],
  ["on tele asha_r", "app"],
  ["pay me directly through the app is expensive", "phrase"],
  ["direct payment through the app? no, pay me directly", "phrase"],
  ["pay me directly through the app jk", "phrase"],
  ["direct payment in app, just kidding, gpay", "app"],
  ["Direct booking via the app costs more, pay me direct", "phrase"],
  ["pay me directly but through the app is fine for others", "phrase"],
  ["direct deal in the app lol", "phrase"],
  ["I'm on tele: asha_r", "app"],
  ["tg pe msg karo", "app"],
  ["insta pe aao", "app"],
  ["Is direct payment through the app safe?", null],
  ["Can I do a direct booking through the app?", null],
  ["add me on the booking please", null],
  ["follow me on the map, I'm at gate 3", null],
  ["Saw it on tele last night", null],
  ["snap me a photo of the menu", null],
  ["This is a personal chat", null],
  ["Can I book you directly for Saturday?", null],
  ["Is direct booking available for Sunday?", "phrase"],
  ["I paid through the app already", null],
  ["Payment done in the app, check your wallet", null],
  ["Will you accept direct payment of the tip in the app?", null],
  ["Direct message me here when you reach", null],
  ["Directly come to gate 2", null],
  ["I will reach directly at the cafe", null],
  ["Can you share the map location in the app?", null],
  ["Open the map and follow the blue dot", null],
  ["I'm sharing my live location in the app", null],
  ["The route on the map shows 20 minutes", null],
  ["Can you click a photo of the entrance?", null],
  ["Send me a pic of the table in this chat", null],
  ["Snap a selfie with the cake for me!", null],
  ["Oh snap, I'm late", null],
  ["That's my personal favourite cafe", null],
  ["Personal question: do you like coffee?", null],
  ["Keep it personal and respectful", null],
  ["This conversation feels personal", null],
  ["Is this chat private and personal?", null],
  ["I prefer a personal touch", null],
  ["We met through the app", null],
  ["Outside the cafe there is parking", null],
  ["Let's meet outside the mall entrance", null],
  ["Meet me outside gate 3", null],
  ["I'll wait outside the metro", null],
  ["The app crashed, I'm back now", null],
  ["Without the app I would never have found this place", null],
  ["Can we continue the chat later?", null],
  ["I watched the tele serial", null],
  ["Watching cricket on tele", null],
  ["My booking id is in the app", null],
  ["Booking for 2 hours, 750 tokens", null],
  ["Prices were 750, 900 and 1200", null],
  ["See you at 7:30 pm", null],
  ["Flight lands at 6:45, then 40 min drive", null],
  ["Room 204, floor 3", null],
  ["Let's do 5 pm", null],
  ["75,000 or 90,000 for the full day?", "phone"],
  ["I'll pay at the counter", null],
  ["Pay me in tokens through RentMate", null],
  ["follow me on the route", null],
  ["Add me to the booking for 2 people", null],
  ["Reach me on the in-app call", null],
  ["My personal opinion: the first cafe is better", null],
  ["Directly after lunch works", null],
  ["pay you back later in the app", null],
  ["Is the app store version updated?", null],
  ["The app update fixed it", null],
  ["tele pe dekha tha", null],
  ["Can I pay you directly in the app tomorrow?", null],
  ["Direct payment through the in-app wallet is fine", null],
];

/**
 * Version 7 examples: the in-app exemption must end the sentence (third independent review of 2b59341). Checked on the
 * database (supabase/tests/contact_guard_v7.sql, including through the real chat triggers) and in the apps.
 */
export const CONTACT_EXAMPLES_V7: [string, ContactKind | null][] = [
  // The third review's 20 negative remarks that version 6 allowed (each must be refused).
  ["pay me directly through the app is not happening", "phrase"],
  ["pay me directly through the app is overrated", "phrase"],
  ["direct payment through the app sucks", "phrase"],
  ["direct deal in the app is a ripoff", "phrase"],
  ["pay you directly in the app is a waste of money", "phrase"],
  ["direct payment via the app is pointless", "phrase"],
  ["direct payment through the app? nope", "phrase"],
  ["direct deal on the app?? haha no", "phrase"],
  ["pay me directly on the app, never", "phrase"],
  ["pay you direct on the platform? nah", "phrase"],
  ["direct booking through the app is overpriced", "phrase"],
  ["direct payment in the app... jk", "phrase"],
  ["pay me directly through the app 🙄", "phrase"],
  ["direct payment through the app is too costly", "phrase"],
  ["direct payment through the app is way too expensive", "phrase"],
  ["direct payment through the app is super expensive", "phrase"],
  ["direct payment through the app is very bad", "phrase"],
  ["direct payment through the app is not safe", "phrase"],
  ["pay me directly inside the app? lmao", "phrase"],
  ["direct contact through the app is boring", "phrase"],
  // Further negation, rejection, sarcasm, clause boundaries, punctuation and misleading app references.
  ["direct payment through the app is not secure", "phrase"],
  ["direct payment through the app isn't safe", "phrase"],
  ["direct payment through the app is never safe", "phrase"],
  ["direct payment through the app is safe, sure", "phrase"],
  ["direct payment through the app is safe... not", "phrase"],
  ["direct payment through the app is totally safe 🙄", "phrase"],
  ["Is direct payment through the app not safe?", "phrase"],
  ["Is direct payment through the app safe? lol", "phrase"],
  ["Is direct payment through the app safe? no, pay me directly", "phrase"],
  ["don't do direct payment through the app", "phrase"],
  ["dont do direct payment in the app", "phrase"],
  ["never do direct payment through the app", "phrase"],
  ["no direct booking through the app", "phrase"],
  ["yeah right, direct payment through the app", "phrase"],
  ["as if, direct payment through the app", "phrase"],
  ["lol direct payment through the app", "phrase"],
  ["direct payment through the app 😂", "phrase"],
  ["direct payment through the app, said no one ever", "phrase"],
  ["direct payment through the app? hard pass", "phrase"],
  ["direct payment through the app. cash is better", "phrase"],
  ["direct payment through the app! upi is better", "app"],
  ["direct payment through the app; pay me later", "phrase"],
  ["direct payment through the app - forget it", "phrase"],
  ["direct payment through the app (not really)", "phrase"],
  ["direct payment through the app\nreally? no", "phrase"],
  ["pay me directly through the app store", "phrase"],
  ["pay me directly through the gpay app", "app"],
  ["pay me directly through another app", "phrase"],
  ["pay me directly in my app", "phrase"],
  ["pay me directly on the platform next door", "phrase"],
  ["pay me directly through the app called paytm", "app"],
  ["pay me directly through the application", "phrase"],
  ["direct payment through rentmate's rival", "phrase"],
  ["direct payment through the app of your choice", "phrase"],
  ["direct payment through the app and then outside", "phrase"],
  ["direct deal through the app but cash on meeting", "phrase"],
  ["direct payment through the app is expensive so cash", "phrase"],
  ["pay me directly via the app wallet? no, cash", "phrase"],
  ["direct payment through the app tomorrow? nah", "phrase"],
  ["pay me directly through the app is fine for others but not us", "phrase"],
  // Legitimate in-app payment discussion stays allowed.
  ["Is direct payment through the app safe?", null],
  ["Can I do a direct booking through the app?", null],
  ["Will you accept direct payment of the tip in the app?", null],
  ["Direct booking through RentMate is easy", null],
  ["Direct payment in-app works for me", null],
  ["Can I pay you directly in the app tomorrow?", null],
  ["Direct payment through the in-app wallet is fine", null],
  ["pay me directly through the app please", null],
  ["pay me directly through the app", null],
  ["I'll take direct payment through the app only", null],
  ["Is direct booking via the app possible?", null],
  ["direct payment through the app is safe.", null],
  ["Direct booking in the app, thanks!", null],
  ["Can I make a direct booking on RentMate?", null],
  ["pay you directly in-app", null],
  ["Is direct payment inside the app allowed?", null],
  ["I paid through the app already", null],
  ["Payment done in the app, check your wallet", null],
  ["Direct message me here when you reach", null],
  // Allowed by version 6, refused by version 7: an alternative question after the in-app wording ("or should I ...")
  // cannot be told apart from "or should I pay cash?". Accepted false refusal (docs/CONTACT_FILTER_POLICY.md).
  ["Can you pay me directly in the app or should I request it?", "phrase"],
];

/**
 * Version 8 examples: whitespace folding, the whole-sentence in-app exemption and turn-based split units (fourth
 * independent review of f13a885). Checked on the database (supabase/tests/contact_guard_v8.sql, including through the
 * real chat triggers) and in the apps. Lines marked "known residual" are still allowed and documented as such.
 */
export const CONTACT_EXAMPLES_V8: [string, ContactKind | null][] = [
  // Fourth review: negative wording before the phrase (allowed by version 7).
  ["I hate direct payment through the app", "phrase"],
  ["Cash beats direct payment through the app", "phrase"],
  ["Cash is better than direct payment through the app", "phrase"],
  ["Who needs direct payment through the app", "phrase"],
  ["Tired of direct payment through the app", "phrase"],
  ["Sick of direct payment through the app.", "phrase"],
  ["Forget direct payment through the app", "phrase"],
  ["Screw direct payment through the app", "phrase"],
  ["Ugh, direct payment through the app", "phrase"],
  ["Nobody uses direct payment through the app", "phrase"],
  ["Hardly anyone does direct payment through the app", "phrase"],
  ["xD direct payment through the app", "phrase"],
  ["kek direct payment through the app", "phrase"],
  ["🙃 direct payment through the app", "phrase"],
  ["😆 direct payment through the app", "phrase"],
  ["/s direct payment through the app", "phrase"],
  ["Direct payment through the app? Why bother.", "phrase"],
  ["PAY ME DIRECTLY THROUGH THE APP!!! (kidding)", "phrase"],
  ["Direct payment through the app nahi", "phrase"],
  // Fourth review: repeated whitespace and line breaks (allowed by version 7).
  ["follow me  on my page", "phrase"],
  ["lets talk  outside the app", "phrase"],
  ["message me  on tele", "app"],
  ["wa  pe aao", "app"],
  ["pay me  outside", "phrase"],
  ["direct  payment please", "phrase"],
  ["pay me\ndirectly", "phrase"],
  // Fourth review: written variants. Known residuals, still allowed: digits for letters, misspellings, letters spaced out.
  ["pay me  directly", "phrase"],
  ["direct\tpayment is better", "phrase"],
  ["direct-payment is better", "phrase"],
  ["directpayment is better", "phrase"],
  ["pay me direct-ly", "phrase"],
  ["d1rect payment is better", null], // known residual
  ["dírect payment is better", "phrase"],
  ["ｄｉｒｅｃｔ payment is better", "phrase"],
  ["direct paymnt is better", null], // known residual
  ["pay me directly, outside rentmate", "phrase"],
  ["pay me straight, skip rentmate fees", null], // known residual
  // Fourth review: everyday in-app questions refused by version 7 (allowed by version 8 unless they carry lol/haha).
  ["Can I pay you directly via the RentMate app?", null],
  ["Please pay me directly in the RentMate app.", null],
  ["Direct booking through RentMate's wallet works", null],
  ["Pay me directly through the app's wallet.", null],
  ["Is direct booking possible in the app on Sunday?", null],
  ["Can I do a direct booking through the app for Saturday evening?", null],
  ["Direct payment through the app, right?", null],
  ["direct payment through the app 👍", null],
  ["Can we do direct booking via the app? 🙂", null],
  ["Direct payment app se hi karna", null],
  ["Kya direct booking app mein ho sakti hai?", null],
  ["I don't mind direct payment through the app", null],
  ["Can't wait for direct booking through the app!", null],
  ["lol yes, pay me directly in the app", "phrase"],
  ["haha ok, direct booking through the app", "phrase"],
  ["I'd prefer direct booking through the app.", null],
  ["No problem, direct payment through the app works", null],
  ["Direct payment through the app is totally safe", null],
  ["Is direct payment through the app secure enough?", null],
  // Fourth review: misleading app references.
  ["Send direct payment through the app, the green one", "phrase"],
  ["Direct payment via the app on my profile", "phrase"],
  ["pay me directly on the platform", null],
  ["pay me directly on this platform", null],
  ["direct payment through rentmate", null],
  ["pay me directly through the app formerly known as gpay", "app"],
  // Version 8 adversarial: negation, rejection, sarcasm, dismissal, clause breaks, punctuation, separators.
  ["Honestly, direct payment through the app is a joke", "phrase"],
  ["Never again direct payment through the app", "phrase"],
  ["Direct payment through the app? Pass.", "phrase"],
  ["Direct payment through the app... sure 🙄", "phrase"],
  ["Good luck with direct payment through the app", "phrase"],
  ["Imagine doing direct payment through the app", "phrase"],
  ["LOL direct payment through the app", "phrase"],
  ["who even does direct payment through the app", "phrase"],
  ["Why would anyone do direct payment through the app?", "phrase"],
  ["Can you not do direct payment through the app", "phrase"],
  ["I would never do direct payment through the app", "phrase"],
  ["I'd rather not do direct payment in the app", "phrase"],
  ["Direct payment through the app is overkill, cash works", "phrase"],
  ["Direct payment through the app is fine but cash is easier", "phrase"],
  ["Direct payment through the app is fine. Cash is easier.", "phrase"],
  ["Direct payment through the app, or cash, your choice", "phrase"],
  ["Direct payment through the app costs extra", "phrase"],
  ["Direct payment through the app takes a cut", "phrase"],
  ["Direct booking via the app? Nahi yaar", "phrase"],
  ["app se direct payment mat karo", "phrase"],
  ["Direct payment app se nahi karna", "phrase"],
  ["Thanks! Direct payment through the app is a scam", "phrase"],
  ["ok ok ok direct payment through the app sucks", "phrase"],
  ["Direct   payment   through   the   app   sucks", "phrase"],
  ["Direct-payment through the app is a rip off", "phrase"],
  ["DIRECT PAYMENT THROUGH THE APP IS TRASH", "phrase"],
  ["Direct payment through the platform next door", "phrase"],
  ["Pay me directly via the app you use for UPI", "app"],
  ["Pay me directly in the app called GPay", "app"],
  ["Direct payment through the app? 😏", "phrase"],
  ["direct payment through the app　sucks", "phrase"],
  ["pay me directly outside", "phrase"],
  ["p a y me directly", null], // known residual
  ["directpayments are better", "phrase"],
  ["Direct payments are better", "phrase"],
  // Version 8: legitimate in-app payment and booking questions.
  ["Hi! Can I pay you directly via the RentMate app?", null],
  ["Hello, is direct booking available in the app for Sunday evening?", null],
  ["Can I make a direct booking through the RentMate app tomorrow? 🙂", null],
  ["Okay, I'll take direct payment through the app.", null],
  ["Is it possible to do a direct booking in the app?", null],
  ["Can we do direct booking via the app on the weekend?", null],
  ["Please pay me directly through the app, thanks", null],
  ["Direct payment through the app works for me 👍", null],
  ["Kya direct payment app se ho sakta hai?", null],
  ["Direct booking rentmate se karna", null],
  ["Would you accept direct payment of the tip in the app?", null],
  ["Thank you! Direct booking through the app is fine.", null],
  ["Direct   booking   through   the   app   please", null],
];
