/**
 * Off-platform contact details are not allowed anywhere members write (founder rule: no number sharing, no
 * WhatsApp or usernames, no outside payments). The database enforces this (private.contact_info in
 * supabase/migrations/20261128090000_contact_info_guard.sql); this copy lets the apps explain it before sending.
 * Both are tested against CONTACT_EXAMPLES so they stay in step.
 */
export type ContactKind = "phone" | "email" | "handle" | "link" | "app" | "phrase";

// Version 7 (supabase/migrations/20261204090000_contact_guard_v7_anchored_exemption.sql, on top of versions 6 to 2).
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

// v6/v7: direct payment or booking, and "pay me directly", count as moving off the platform. A phrase is exempt only
// when in-app wording is ATTACHED to it: same clause (no punctuation between), at most three ordinary words apart
// (but/or/and/lol/not/instead... break it). v7: the in-app wording must also END the message: after it only a short
// positive word ("safe", "possible", "please"...) and sentence punctuation may follow. Anything else after it ("is way
// too expensive", "sucks", "? nope", ", sure", an emoji) cancels the exemption, so negative remarks no longer depend
// on a list of negative words. Each phrase must be exempt on its own: exempt phrases are removed and any remaining
// one is refused. No phrase is exempt when the message negates the app ("not through the app", "skip the app"),
// negates the payment phrase ("don't do direct payment"), or carries a joke or rejection marker ("lol", "jk", "nope",
// "yeah right", "as if", 🙄 😂). docs/CONTACT_FILTER_POLICY.md.
const DIRECT_PHRASE = "((pay|paying) (me|you) (direct|directly)|direct (payment|deal|booking|contact))";
const DIRECT = new RegExp(
  `(^|[^a-z0-9])((pay|paying) (me|you) (direct|directly|outside)|direct (payment|deal|booking|contact))${END}`,
);
// v7: what may follow the in-app wording, in this order, before the end of the message: an in-app noun ("wallet"), a
// time ("tomorrow"), a positive state ("is safe", "works for me"), a courtesy word ("please"), sentence punctuation.
const IN_APP_TAIL =
  "(?=( (wallet|chat|tokens|checkout|payment|payments|booking|bookings))?" +
  "( (today|tomorrow|tonight|now|later|this week|next week))?" +
  "(( (is|are|it's|its|it is))? (safe|secure|fine|ok|okay|easy|easier|possible|allowed|available|supported|enabled|accepted)| works( for me)?)?" +
  "(,? (please|pls|plz|only|thanks|thank you|then|too|instead))?[ \\t\\r\\n.!?]*$)";
const ATTACHED_IN_APP = new RegExp(
  `(^|[^a-z0-9])${DIRECT_PHRASE}` +
    "( (?!(but|or|and|lol|lmao|haha|jk|not|no|nahi|nah|instead|rather|because|cos|coz|though|except|so)(?![a-z']))[a-z']+){0,3}" +
    `( (through|thru|via|in|on|using|inside|within) (the |this )?(app|rentmate|platform)| in-app)${END}` +
    IN_APP_TAIL,
  "g",
);
/** v6: the app itself negated anywhere in the text (all messages of a split check together) cancels every exemption. */
const NOT_IN_APP = new RegExp(
  "(^|[^a-z0-9])(not|never|without|outside|instead of|rather than|bypass|skip|avoid|no need for)" +
    `( [a-z']+){0,3} (the |this )?(app|rentmate|platform)${END}` +
    `|n't( [a-z']+){0,3} (the |this )?(app|rentmate|platform)${END}`,
);
/** v7: cancels the exemptions of one sentence: the payment phrase negated, or a joke, sarcasm or rejection marker. */
const SENTENCE_NO_EXEMPTION = new RegExp(
  `(^|[^a-z0-9])(not|never|no|dont|don't|do not|won't|wont|cannot|can't|cant|shouldn't|nahi|mat)( [a-z']+){0,3} ${DIRECT_PHRASE}${END}` +
    "|(^|[^a-z0-9])(lol|lmao|rofl|haha+|hehe+|jk|just kidding|kidding|yeah right|as if|nope|nah|nahi|no way|sarcasm)(?![a-z0-9])" +
    "|🙄|😂|🤣|😏|😜|😉|🤡|😒",
);
/**
 * v7: marks the boundary between messages in the rolling split check (private.reject_split_contact joins with it). A
 * member's own text can never contain it: findContactInfo and the database turn it into a space first.
 */
export const MESSAGE_BOUNDARY = "\u001e";

/**
 * v7: the sentences an exemption is judged in. Messages of a split check are kept apart only where a message ends a
 * sentence (. ! ?); otherwise the next message continues it ("direct payment through the app" then "sucks").
 */
function exemptionUnits(text: string): string[] {
  const out: string[] = [];
  let cur: string | null = null;
  for (const part of text.split(MESSAGE_BOUNDARY)) {
    cur = cur === null ? part : `${cur} ${part}`;
    if (/[.!?][ \t\r\n]*$/.test(cur)) {
      out.push(cur);
      cur = null;
    }
  }
  if (cur !== null) out.push(cur);
  return out;
}

function normalise(text: string): string {
  let t = text.toLowerCase();
  t = [...t]
    .map((ch) => {
      const i = DIGIT_FROM.indexOf(ch);
      return i >= 0 ? DIGIT_TO[i] : ch;
    })
    .join("");
  // v4: invisible characters are removed, and o/i/l written between digits count as digits ("98765 432l0").
  t = t.replace(/[\u200b-\u200d\u2060\ufeff\u00ad]/g, "");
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
  return contactInfoJoined(text.split(MESSAGE_BOUNDARY).join(" "), strict);
}

/** As findContactInfo, for text that may contain MESSAGE_BOUNDARY (private.contact_info_joined). */
export function contactInfoJoined(text: string, strict = true): ContactKind | null {
  if (!text) return null;
  const units = normalise(text);
  const t = units.split(MESSAGE_BOUNDARY).join(" ");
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
  const rest = NOT_IN_APP.test(t)
    ? t
    : exemptionUnits(units)
        .map((u) => (SENTENCE_NO_EXEMPTION.test(u) ? u : u.replace(ATTACHED_IN_APP, " ")))
        .join(" ");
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
): ContactKind | null {
  const since = now - SPLIT_WINDOW.minutes * 60_000;
  const window = ownRecent
    .filter((m) => Date.parse(m.created_at) > since)
    .sort((a, b) => Date.parse(a.created_at) - Date.parse(b.created_at))
    .slice(-SPLIT_WINDOW.messages)
    .map((m) => m.body);
  if (!window.length) return null;
  // As the database: each message is cleaned of the boundary character, then joined with it (v7).
  const clean = (b: string) => b.split(MESSAGE_BOUNDARY).join(" ");
  const prior = window.map(clean).join(MESSAGE_BOUNDARY);
  const kind = contactInfoJoined(`${prior}${MESSAGE_BOUNDARY}${clean(next)}`, true);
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
