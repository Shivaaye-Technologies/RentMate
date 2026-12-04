/**
 * Off-platform contact details are not allowed anywhere members write (founder rule: no number sharing, no
 * WhatsApp or usernames, no outside payments). The database enforces this (private.contact_info in
 * supabase/migrations/20261128090000_contact_info_guard.sql); this copy lets the apps explain it before sending.
 * Both are tested against CONTACT_EXAMPLES so they stay in step.
 */
export type ContactKind = "phone" | "email" | "handle" | "link" | "app" | "phrase";

// Version 9 (supabase/migrations/20261205090000_contact_guard_v9_normalise_and_order.sql, on top of versions 8 to 2).
// Same steps, same order as the SQL. docs/CONTACT_FILTER_POLICY.md explains each rule and its trade-offs.
const DIGIT_WORDS =
  "zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|ek|teen|char|paanch|panch|chhe|saat|aath|nau";
/**
 * v9: every Unicode decimal digit (all scripts, generated from the Unicode Nd category) and the Unicode 16 outlined
 * letters and digits, as ASCII; Cyrillic and Greek letters that look like Latin ones ("dir\u0435ctly" with a Cyrillic
 * \u0435), full-width @ and dot. The database translates the same code points (private.contact_normalise).
 */
const DIGIT_FROM =
  "\u0660\u0661\u0662\u0663\u0664\u0665\u0666\u0667\u0668\u0669\u06f0\u06f1\u06f2\u06f3\u06f4\u06f5\u06f6\u06f7\u06f8\u06f9\u07c0\u07c1\u07c2\u07c3\u07c4\u07c5\u07c6\u07c7\u07c8\u07c9\u0966\u0967\u0968\u0969\u096a\u096b\u096c\u096d\u096e\u096f\u09e6\u09e7\u09e8\u09e9\u09ea\u09eb\u09ec\u09ed\u09ee\u09ef\u0a66\u0a67\u0a68\u0a69\u0a6a\u0a6b\u0a6c\u0a6d\u0a6e\u0a6f\u0ae6\u0ae7\u0ae8\u0ae9\u0aea\u0aeb\u0aec\u0aed\u0aee\u0aef\u0b66\u0b67\u0b68\u0b69\u0b6a\u0b6b\u0b6c\u0b6d\u0b6e\u0b6f\u0be6\u0be7\u0be8\u0be9\u0bea\u0beb\u0bec\u0bed\u0bee\u0bef\u0c66\u0c67\u0c68\u0c69\u0c6a\u0c6b\u0c6c\u0c6d\u0c6e\u0c6f\u0ce6\u0ce7\u0ce8\u0ce9\u0cea\u0ceb\u0cec\u0ced\u0cee\u0cef\u0d66\u0d67\u0d68\u0d69\u0d6a\u0d6b\u0d6c\u0d6d\u0d6e\u0d6f\u0de6\u0de7\u0de8\u0de9\u0dea\u0deb\u0dec\u0ded\u0dee\u0def\u0e50\u0e51\u0e52\u0e53\u0e54\u0e55\u0e56\u0e57\u0e58\u0e59\u0ed0\u0ed1\u0ed2\u0ed3\u0ed4\u0ed5\u0ed6\u0ed7\u0ed8\u0ed9\u0f20\u0f21\u0f22\u0f23\u0f24\u0f25\u0f26\u0f27\u0f28\u0f29\u1040\u1041\u1042\u1043\u1044\u1045\u1046\u1047\u1048\u1049\u1090\u1091\u1092\u1093\u1094\u1095\u1096\u1097\u1098\u1099\u17e0\u17e1\u17e2\u17e3\u17e4\u17e5\u17e6\u17e7\u17e8\u17e9\u1810\u1811\u1812\u1813\u1814\u1815\u1816\u1817\u1818\u1819\u1946\u1947\u1948\u1949\u194a\u194b\u194c\u194d\u194e\u194f\u19d0\u19d1\u19d2\u19d3\u19d4\u19d5\u19d6\u19d7\u19d8\u19d9\u1a80\u1a81\u1a82\u1a83\u1a84\u1a85\u1a86\u1a87\u1a88\u1a89\u1a90\u1a91\u1a92\u1a93\u1a94\u1a95\u1a96\u1a97\u1a98\u1a99\u1b50\u1b51\u1b52\u1b53\u1b54\u1b55\u1b56\u1b57\u1b58\u1b59\u1bb0\u1bb1\u1bb2\u1bb3\u1bb4\u1bb5\u1bb6\u1bb7\u1bb8\u1bb9\u1c40\u1c41\u1c42\u1c43\u1c44\u1c45\u1c46\u1c47\u1c48\u1c49\u1c50\u1c51\u1c52\u1c53\u1c54\u1c55\u1c56\u1c57\u1c58\u1c59\ua620\ua621\ua622\ua623\ua624\ua625\ua626\ua627\ua628\ua629\ua8d0\ua8d1\ua8d2\ua8d3\ua8d4\ua8d5\ua8d6\ua8d7\ua8d8\ua8d9\ua900\ua901\ua902\ua903\ua904\ua905\ua906\ua907\ua908\ua909\ua9d0\ua9d1\ua9d2\ua9d3\ua9d4\ua9d5\ua9d6\ua9d7\ua9d8\ua9d9\ua9f0\ua9f1\ua9f2\ua9f3\ua9f4\ua9f5\ua9f6\ua9f7\ua9f8\ua9f9\uaa50\uaa51\uaa52\uaa53\uaa54\uaa55\uaa56\uaa57\uaa58\uaa59\uabf0\uabf1\uabf2\uabf3\uabf4\uabf5\uabf6\uabf7\uabf8\uabf9\uff10\uff11\uff12\uff13\uff14\uff15\uff16\uff17\uff18\uff19\u{104a0}\u{104a1}\u{104a2}\u{104a3}\u{104a4}\u{104a5}\u{104a6}\u{104a7}\u{104a8}\u{104a9}\u{10d30}\u{10d31}\u{10d32}\u{10d33}\u{10d34}\u{10d35}\u{10d36}\u{10d37}\u{10d38}\u{10d39}\u{10d40}\u{10d41}\u{10d42}\u{10d43}\u{10d44}\u{10d45}\u{10d46}\u{10d47}\u{10d48}\u{10d49}\u{11066}\u{11067}\u{11068}\u{11069}\u{1106a}\u{1106b}\u{1106c}\u{1106d}\u{1106e}\u{1106f}\u{110f0}\u{110f1}\u{110f2}\u{110f3}\u{110f4}\u{110f5}\u{110f6}\u{110f7}\u{110f8}\u{110f9}\u{11136}\u{11137}\u{11138}\u{11139}\u{1113a}\u{1113b}\u{1113c}\u{1113d}\u{1113e}\u{1113f}\u{111d0}\u{111d1}\u{111d2}\u{111d3}\u{111d4}\u{111d5}\u{111d6}\u{111d7}\u{111d8}\u{111d9}\u{112f0}\u{112f1}\u{112f2}\u{112f3}\u{112f4}\u{112f5}\u{112f6}\u{112f7}\u{112f8}\u{112f9}\u{11450}\u{11451}\u{11452}\u{11453}\u{11454}\u{11455}\u{11456}\u{11457}\u{11458}\u{11459}\u{114d0}\u{114d1}\u{114d2}\u{114d3}\u{114d4}\u{114d5}\u{114d6}\u{114d7}\u{114d8}\u{114d9}\u{11650}\u{11651}\u{11652}\u{11653}\u{11654}\u{11655}\u{11656}\u{11657}\u{11658}\u{11659}\u{116c0}\u{116c1}\u{116c2}\u{116c3}\u{116c4}\u{116c5}\u{116c6}\u{116c7}\u{116c8}\u{116c9}\u{116d0}\u{116d1}\u{116d2}\u{116d3}\u{116d4}\u{116d5}\u{116d6}\u{116d7}\u{116d8}\u{116d9}\u{116da}\u{116db}\u{116dc}\u{116dd}\u{116de}\u{116df}\u{116e0}\u{116e1}\u{116e2}\u{116e3}\u{11730}\u{11731}\u{11732}\u{11733}\u{11734}\u{11735}\u{11736}\u{11737}\u{11738}\u{11739}\u{118e0}\u{118e1}\u{118e2}\u{118e3}\u{118e4}\u{118e5}\u{118e6}\u{118e7}\u{118e8}\u{118e9}\u{11950}\u{11951}\u{11952}\u{11953}\u{11954}\u{11955}\u{11956}\u{11957}\u{11958}\u{11959}\u{11bf0}\u{11bf1}\u{11bf2}\u{11bf3}\u{11bf4}\u{11bf5}\u{11bf6}\u{11bf7}\u{11bf8}\u{11bf9}\u{11c50}\u{11c51}\u{11c52}\u{11c53}\u{11c54}\u{11c55}\u{11c56}\u{11c57}\u{11c58}\u{11c59}\u{11d50}\u{11d51}\u{11d52}\u{11d53}\u{11d54}\u{11d55}\u{11d56}\u{11d57}\u{11d58}\u{11d59}\u{11da0}\u{11da1}\u{11da2}\u{11da3}\u{11da4}\u{11da5}\u{11da6}\u{11da7}\u{11da8}\u{11da9}\u{11de0}\u{11de1}\u{11de2}\u{11de3}\u{11de4}\u{11de5}\u{11de6}\u{11de7}\u{11de8}\u{11de9}\u{11f50}\u{11f51}\u{11f52}\u{11f53}\u{11f54}\u{11f55}\u{11f56}\u{11f57}\u{11f58}\u{11f59}\u{16130}\u{16131}\u{16132}\u{16133}\u{16134}\u{16135}\u{16136}\u{16137}\u{16138}\u{16139}\u{16a60}\u{16a61}\u{16a62}\u{16a63}\u{16a64}\u{16a65}\u{16a66}\u{16a67}\u{16a68}\u{16a69}\u{16ac0}\u{16ac1}\u{16ac2}\u{16ac3}\u{16ac4}\u{16ac5}\u{16ac6}\u{16ac7}\u{16ac8}\u{16ac9}\u{16b50}\u{16b51}\u{16b52}\u{16b53}\u{16b54}\u{16b55}\u{16b56}\u{16b57}\u{16b58}\u{16b59}\u{16d70}\u{16d71}\u{16d72}\u{16d73}\u{16d74}\u{16d75}\u{16d76}\u{16d77}\u{16d78}\u{16d79}\u{1ccf0}\u{1ccf1}\u{1ccf2}\u{1ccf3}\u{1ccf4}\u{1ccf5}\u{1ccf6}\u{1ccf7}\u{1ccf8}\u{1ccf9}\u{1d7ce}\u{1d7cf}\u{1d7d0}\u{1d7d1}\u{1d7d2}\u{1d7d3}\u{1d7d4}\u{1d7d5}\u{1d7d6}\u{1d7d7}\u{1d7d8}\u{1d7d9}\u{1d7da}\u{1d7db}\u{1d7dc}\u{1d7dd}\u{1d7de}\u{1d7df}\u{1d7e0}\u{1d7e1}\u{1d7e2}\u{1d7e3}\u{1d7e4}\u{1d7e5}\u{1d7e6}\u{1d7e7}\u{1d7e8}\u{1d7e9}\u{1d7ea}\u{1d7eb}\u{1d7ec}\u{1d7ed}\u{1d7ee}\u{1d7ef}\u{1d7f0}\u{1d7f1}\u{1d7f2}\u{1d7f3}\u{1d7f4}\u{1d7f5}\u{1d7f6}\u{1d7f7}\u{1d7f8}\u{1d7f9}\u{1d7fa}\u{1d7fb}\u{1d7fc}\u{1d7fd}\u{1d7fe}\u{1d7ff}\u{1e140}\u{1e141}\u{1e142}\u{1e143}\u{1e144}\u{1e145}\u{1e146}\u{1e147}\u{1e148}\u{1e149}\u{1e2f0}\u{1e2f1}\u{1e2f2}\u{1e2f3}\u{1e2f4}\u{1e2f5}\u{1e2f6}\u{1e2f7}\u{1e2f8}\u{1e2f9}\u{1e4f0}\u{1e4f1}\u{1e4f2}\u{1e4f3}\u{1e4f4}\u{1e4f5}\u{1e4f6}\u{1e4f7}\u{1e4f8}\u{1e4f9}\u{1e5f1}\u{1e5f2}\u{1e5f3}\u{1e5f4}\u{1e5f5}\u{1e5f6}\u{1e5f7}\u{1e5f8}\u{1e5f9}\u{1e5fa}\u{1e950}\u{1e951}\u{1e952}\u{1e953}\u{1e954}\u{1e955}\u{1e956}\u{1e957}\u{1e958}\u{1e959}\u{1fbf0}\u{1fbf1}\u{1fbf2}\u{1fbf3}\u{1fbf4}\u{1fbf5}\u{1fbf6}\u{1fbf7}\u{1fbf8}\u{1fbf9}\ua7f1\u{1ccd6}\u{1ccd7}\u{1ccd8}\u{1ccd9}\u{1ccda}\u{1ccdb}\u{1ccdc}\u{1ccdd}\u{1ccde}\u{1ccdf}\u{1cce0}\u{1cce1}\u{1cce2}\u{1cce3}\u{1cce4}\u{1cce5}\u{1cce6}\u{1cce7}\u{1cce8}\u{1cce9}\u{1ccea}\u{1cceb}\u{1ccec}\u{1cced}\u{1ccee}\u{1ccef}\u{1ccf0}\u{1ccf1}\u{1ccf2}\u{1ccf3}\u{1ccf4}\u{1ccf5}\u{1ccf6}\u{1ccf7}\u{1ccf8}\u{1ccf9}";
const DIGIT_TO =
  "0123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789012345678901234567890123456789sabcdefghijklmnopqrstuvwxyz0123456789";
const CONFUSABLE_FROM =
  "\u0430\u0435\u043e\u0440\u0441\u0443\u0445\u0456\u0458\u0455\u0501\u051b\u051d\u04cf\u04bb\u03b1\u03bf\u03b5\u03c1\u03bd\u03b9\u03ba\u03c4\u03c5\u03c7\u0131\u0410\u0415\u041e\u0420\u0421\u0423\u0425\u0406\u0408\u0405\u04ba\u0391\u039f\u0395\u03a1\u039d\u0399\u039a\u03a4\u03a5\u03a7\uff20\uff0e";
const CONFUSABLE_TO = "aeopcyxijsdqwlhaoepviktuxiaeopcyxijshaoepniktyx@.";
const FOLD = new Map<string, string>([
  ...Array.from(DIGIT_FROM).map((c, i): [string, string] => [c, DIGIT_TO[i]]),
  ...Array.from(CONFUSABLE_FROM).map((c, i): [string, string] => [c, CONFUSABLE_TO[i]]),
]);
/**
 * v9: characters that render as nothing (format controls, bidi marks, fillers, variation selectors, tags, control
 * characters) are removed before any rule runs: "98765\u200e43210" reads "9876543210". Line separators (U+0085) are
 * whitespace. The two split-check separators (U+001E, U+001F) are kept. The database removes the same set
 * (private.contact_normalise).
 */
export const INVISIBLE_SOURCE =
  "[\\u0000-\\u0008\\u000e-\\u001d\\u007f-\\u009f\\u00ad\\u034f\\u0600-\\u0605\\u061c\\u06dd\\u070f" +
  "\\u0890\\u0891\\u08e2\\u115f\\u1160\\u17b4\\u17b5\\u180b-\\u180f\\u200b-\\u200f\\u202a-\\u202e\\u2060-\\u206f\\u2800" +
  "\\u3164\\ufe00-\\ufe0f\\ufeff\\uffa0\\ufff9-\\ufffb\\u{110bd}\\u{110cd}\\u{13430}-\\u{1343f}\\u{1bca0}-\\u{1bca3}" +
  "\\u{1d173}-\\u{1d17a}\\u{e0000}-\\u{e007f}\\u{e0100}-\\u{e01ef}]";
// eslint-disable-next-line no-misleading-character-class -- every listed code point is matched on its own and removed
const INVISIBLE = new RegExp(INVISIBLE_SOURCE, "gu");
const TLD = "com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio";
/** Ordinary words that end a sentence before an unspaced full stop ("call me.In the evening"), never a domain. */
const NOT_DOMAINS =
  "me|you|i|it|is|am|at|on|in|so|ok|us|we|he|she|go|do|no|to|up|and|the|time|here|there|now|then|bye|yes|hi|" +
  "see|call|text|later|soon|morning|evening|night|today|tomorrow";
const PROVIDERS = "gmail|yahoo|ymail|outlook|hotmail|rediffmail|icloud|protonmail";
const END = "(?![a-z0-9])";

// v9: numbers are read as digit groups ("#" marks where a separator was). A mobile number may start and end at any
// group boundary, so stray digits around it ("at 7 9876543210", "9876543210 5", "1-9876543210") no longer hide it.
const MOBILE = /(^|[^0-9])(\+?9#?1#?|0#?)?[6-9](#?[0-9]){9}([^0-9]|$)/;
const INTERNATIONAL = /(\+|(^|[^0-9])00)[0-9]{9,14}/;
const LANDLINE = /(^|[^0-9])0#?[1-9](#?[0-9]){9}([^0-9]|$)/;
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
// v9: common misspellings of "direct" and "payment" ("dirrectly", "d1rect", "directt", "paymnt", "pymnt") and paying
// in cash, in person or "straight" (not "straight away") also count. Only the exact spellings in DIRECT_PHRASE can be
// exempt, so "Can I pay you dirrectly in the app?" is refused and the member is asked to rephrase.
const DIR = "d[i1!l|]?r+[e3]*c+t+";
const PAYMENT_WORD = "(payments?|paymnts?|pymnts?|paymants?|paymets?|paiments?|pmts?)";
const DIRECT = new RegExp(
  `(^|[^a-z0-9])((pay|paying|py|pai) ?(me|you|u) ?(${DIR}(ly|lly|li|ley|ely)?|outside|offline|cash|in cash|by cash|` +
    "personally|in person|by hand|in hand|straight(?! (away|from|through|thru|via|in|on|using|to the app)(?![a-z])))" +
    `|${DIR} ?(${PAYMENT_WORD}|deals?|bookings?|contact))${END}`,
);
/**
 * v9: requests to avoid RentMate's fee, cancel a booking for cash, or settle outside the platform. A question about a
 * fee inside the app ("Is there a cancellation fee?") is not one of these.
 */
const FEE_AVOIDANCE = new RegExp(
  "(^|[^a-z0-9])(" +
    "(skip|skipping|avoid|avoiding|bypass|bypassing|dodge|dodging|evade|evading|escape|save on|cut out|get around|" +
    "work around)( paying)?( the| any| all| their| its| those| these| that)?( rentmate's| rentmate| app's| app| " +
    "platform's| platform)?( service| booking| platform| app)? (fees?|commissions?|cut|margin|percentage|middle ?man|" +
    "middlemen)" +
    "|cut out (the )?(app|platform|rentmate)" +
    "|(without|minus|free of|w/o|bina) (the )?(rentmate|app|platform)('s)? (fees?|commissions?|cut|charges?)" +
    "|(why|don't|dont|do not|never|no need to|no point in) (give|giving|pay|paying)( to)? (rentmate|the app|the " +
    "platform|app|platform)( a| any| their| its| the)?( [0-9]+ ?%| percent| commission| fees?| cut| anything| money| " +
    "extra| a single rupee)" +
    "|cancel[a-z]*( [a-z']+){0,4} (booking|request|it)( [a-z',]+){0,4} (pay|give|hand)( you| u| me)?( the| in| by| " +
    "with)? cash(?! ?back)" +
    "|(settle|settling|settlement|pay|paying|payment|payments|deal|dealing|transaction|transact)( it| up| this| " +
    "that| the rest| everything| the payment| directly| privately)? (outside|offline|off-app|offapp|off the (app|" +
    "platform)|off platform|privately|in private|between us|between ourselves)" +
    "|(transfer|send|give|hand)( me| you| u)?( the| your| my)? (money|amount|payment|cash)( to me| to you| to u)? " +
    "(directly|personally|in person|in cash|in hand|outside|offline)" +
    "|cash (on|at|when|after|upon) (the day|meeting|the meeting|the spot|spot|arrival|we meet|i arrive|you arrive)" +
    "|(do|take|move|keep|doing|taking) (it|this|things|the chat|the deal|the payment|everything) (off-app|offapp|" +
    "off the (app|platform))" +
    `|off-app|offapp)${END}`,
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
/** v9: a third reading in which runs of three or more single letters are one word ("p a y", "d.i.r.e.c.t.l.y"). */
const LETTER_RUN = /(^|[^a-z0-9])((?:[a-z][ ._*|/\\\u00b7\u2022-]+){2,}[a-z])(?![a-z0-9])/g;
const RUN_SEPARATORS = /[ ._*|/\\\u00b7\u2022-]+/g;

function normalise(text: string): string {
  // v8: compatibility forms (full-width letters, ligatures) and accents are folded: "ｄírect" reads "direct".
  let t = text
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .normalize("NFKC")
    .toLowerCase();
  t = Array.from(t, (ch) => FOLD.get(ch) ?? ch).join("");
  // v4/v9: invisible characters are removed, and o/i/l written between digits count as digits ("98765 432l0").
  t = t.replace(INVISIBLE, "");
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

/** v9: the normalised text the rules read (exported for the parity tests; the database has private.contact_normalise). */
export const contactNormalise = normalise;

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
  if (spaced !== units) {
    const k = contactRules(spaced, strict);
    if (k) return k;
  }
  // v9: and on the reading in which runs of single letters are words ("p a y me directly").
  const collapsed = units.replace(
    LETTER_RUN,
    (_m, pre: string, run: string) => pre + run.replace(RUN_SEPARATORS, ""),
  );
  return collapsed === units ? null : contactRules(collapsed, strict);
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
function exemptTurn(turn: string): [string, string] {
  const units: { parts: string[]; exempt: boolean }[] = [];
  let unit: { parts: string[]; exempt: boolean } | null = null;
  for (const raw of turn.split(SAME_TURN)) {
    const part = raw.replace(/ {2,}/g, " ").trim();
    const text = unit ? unit.parts.join(" ") : "";
    const opened = unit !== null && DIRECT.test(text);
    if (unit !== null && (opened || (!DIRECT.test(part) && DIRECT.test(`${text} ${part}`)))) {
      unit.parts.push(part);
      unit.exempt = opened
        ? unit.exempt && (EXEMPT_UNIT.test(part) || COURTESY_ONLY.test(part))
        : EXEMPT_UNIT.test(`${text} ${part}`);
    } else {
      unit = { parts: [part], exempt: EXEMPT_UNIT.test(part) };
      units.push(unit);
    }
  }
  const rest = units.map((u) => (u.exempt ? " " : u.parts.join(" "))).join(" ");
  // v9: the same text with consecutive non-exempt messages glued where both sides are letters ("pay me di" then
  // "rectly" reads "pay me directly"). An exempt unit is a hard break and is never glued to anything.
  let glued = "";
  let previousIsMessage = false;
  for (const u of units) {
    if (u.exempt) {
      glued += " | ";
      previousIsMessage = false;
      continue;
    }
    for (const part of u.parts) {
      if (part === "") continue;
      glued = previousIsMessage ? gluePart(glued, part) : `${glued} ${part}`;
      previousIsMessage = true;
    }
  }
  return [rest, glued];
}

/** v9: `a` and `b` joined with no space when `a` ends and `b` starts with a letter, otherwise with one space. */
function gluePart(a: string, b: string): string {
  if (b === "") return a;
  if (a === "") return b;
  return /[a-z]$/.test(a) && /^[a-z]/.test(b) ? a + b : `${a} ${b}`;
}

/**
 * v9: a phone number in normalised text. Digits split by separators are joined, keeping a "#" where each separator
 * was: "98 76-54.3210", "98765,43210" and "98765, 43210" count as one number. A comma followed by a space joins only
 * groups of four or more digits, so a price list such as "750, 900, 1200" stays three amounts. Groups of four or more
 * digits split by one or two short words are joined too ("98765 then 43210", not "750 to 900 for 1200").
 */
function hasPhone(t: string): boolean {
  const marked = t
    .replace(/([0-9]{4,})\s*,\s*(?=[0-9]{4,})/g, "$1#")
    .replace(/([0-9])(?:[\s().+/_-]+|,)(?=[0-9])/g, "$1#");
  const joined = marked.replace(/#/g, "");
  const worded = marked.replace(
    /([0-9](?:#?[0-9]){3,})[\s,.-]+(?:[a-z]{1,8}[\s,.-]+){1,2}(?=[0-9](?:#?[0-9]){3,})/g,
    "$1#",
  );
  return (
    MOBILE.test(marked) ||
    MOBILE.test(worded) ||
    INTERNATIONAL.test(joined) ||
    LANDLINE.test(marked) ||
    /[0-9]{11,}/.test(t) ||
    SPOKEN_DIGITS.test(t)
  );
}

/** v9: messages of a split check that are only digits and separators, in order ("98765", "ok", "43210" -> "98765 43210"). */
function digitFragments(units: string): string | null {
  const parts = units.split(MESSAGE_BOUNDARY).flatMap((x) => x.split(SAME_TURN));
  if (parts.length < 2) return null;
  const kept = parts
    .map((p) => p.trim())
    .filter((p) => /^[0-9 ().+/_,.#-]+$/.test(p) && p.replace(/[^0-9]/g, "").length >= 2);
  return kept.length >= 2 ? kept.join(" ") : null;
}

/** The rules on normalised text that may contain the two separators (private.contact_rules). */
function contactRules(units: string, strict: boolean): ContactKind | null {
  const t = spaceSeparators(units).replace(/ {2,}/g, " ");
  if (!t.trim()) return null;
  const fragments = digitFragments(units);
  if (hasPhone(t) || (fragments !== null && hasPhone(fragments))) return "phone";
  if (EMAIL.test(t) || EMAIL_SPELLED.test(t) || EMAIL_PROVIDER.test(t)) return "email";
  if (HANDLE.test(t)) return "handle";
  if (LINK.test(t)) return "link";
  if (!strict) return null;
  // v9: within one turn, consecutive messages are also read glued where both sides are letters ("whats" "app me").
  const tGlued = spaceSeparators(
    units
      .split(MESSAGE_BOUNDARY)
      .map((x) => gluedTurn(x))
      .join(" "),
  ).replace(/ {2,}/g, " ");
  if (APPS.test(t) || APPS.test(tGlued)) return "app";
  if (PHRASES.test(t) || PHRASES.test(tGlued)) return "phrase";
  if (FEE_AVOIDANCE.test(t) || FEE_AVOIDANCE.test(tGlued)) return "phrase";
  // v8: exempt units are removed; everything else is checked for the payment phrase.
  if (NOT_IN_APP.test(t)) return DIRECT.test(t) || DIRECT.test(tGlued) ? "phrase" : null;
  const turns = units.split(MESSAGE_BOUNDARY).map(exemptTurn);
  const rest = turns.map((x) => x[0]).join(" ");
  const restGlued = turns.map((x) => x[1]).join(" | ");
  if (DIRECT.test(rest) || DIRECT.test(restGlued)) return "phrase";
  return null;
}

/** v9: one turn's messages glued where both sides are letters. */
function gluedTurn(turn: string): string {
  return turn
    .split(SAME_TURN)
    .map((p) => p.trim())
    .reduce((acc, p) => gluePart(acc, p), "");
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
  const seps = window.map((m, i) =>
    i === 0
      ? ""
      : repliedBetween(Date.parse(window[i - 1].created_at), Date.parse(m.created_at))
        ? MESSAGE_BOUNDARY
        : SAME_TURN,
  );
  const last = Date.parse(window[window.length - 1].created_at);
  const sep = repliedBetween(last, now) ? MESSAGE_BOUNDARY : SAME_TURN;
  // v9: every run of recent messages that ends with this one is checked, longest first. The new message is refused
  // when it completes a contact detail that the same run without it did not already contain, so earlier messages that
  // already read as contact details (however they got there) never switch the check off.
  for (let i = 0; i < window.length; i++) {
    let prior = clean(window[i].body);
    for (let j = i + 1; j < window.length; j++) prior += seps[j] + clean(window[j].body);
    const kind = contactInfoJoined(`${prior}${sep}${clean(next)}`, true);
    if (kind && !contactInfoJoined(prior, true)) return kind;
  }
  return null;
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
  // Fourth review: written variants. (Its residuals "d1rect", "paymnt", "p a y" and fee avoidance moved to _V9.)
  ["pay me  directly", "phrase"],
  ["direct\tpayment is better", "phrase"],
  ["direct-payment is better", "phrase"],
  ["directpayment is better", "phrase"],
  ["pay me direct-ly", "phrase"],
  ["dírect payment is better", "phrase"],
  ["ｄｉｒｅｃｔ payment is better", "phrase"],
  ["pay me directly, outside rentmate", "phrase"],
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

/**
 * Version 9 (fifth independent review of c116128). Every entry is checked against the website/Android module here and
 * against the database through supabase/tests/contact_guard_v9.sql (generated).
 */
export const CONTACT_EXAMPLES_V9: [string, ContactKind | null][] = [
  // Fifth review H1: a mobile number next to stray digits (allowed by version 8).
  ["at 7 9876543210", "phone"],
  ["9876543210 5", "phone"],
  ["1 9876543210", "phone"],
  ["5 98765 43210", "phone"],
  ["room 5 98765 43210", "phone"],
  ["1-9876543210", "phone"],
  ["x1 9876543210", "phone"],
  ["98765 43210 7", "phone"],
  ["cost 500 98765 43210", "phone"],
  ["5 9 8 7 6 5 4 3 2 1 0", "phone"],
  ["I'll be there by 5 9876543210", "phone"],
  ["9876543210", "phone"],
  ["98765 43210", "phone"],
  ["+91 98765 43210", "phone"],
  ["Table 4, 98765 43210", "phone"],
  ["2 people, 9876543210", "phone"],
  ["0 9876543210", "phone"],
  ["98765#43210", "phone"],
  ["૯૮૭૬૫૪૩૨૧૦", "phone"],
  ["௯௮௭௬௫௪௩௨௧௦", "phone"],
  ["੯੮੭੬੫੪੩੨੧੦", "phone"],
  // Fifth review H2: the 25-character corpus between digits and inside words (23 of them were bypasses).
  ["98765\u001c43210", "phone"], // U+001C
  ["9\u001c8\u001c7\u001c6\u001c5\u001c4\u001c3\u001c2\u001c1\u001c0", "phone"], // U+001C
  ["pay me dir\u001cectly", "phrase"], // U+001C
  ["asha.r\u001c@gmail.com", "email"], // U+001C
  ["whats\u001capp me", "app"], // U+001C
  ["98765\u001d43210", "phone"], // U+001D
  ["9\u001d8\u001d7\u001d6\u001d5\u001d4\u001d3\u001d2\u001d1\u001d0", "phone"], // U+001D
  ["pay me dir\u001dectly", "phrase"], // U+001D
  ["asha.r\u001d@gmail.com", "email"], // U+001D
  ["whats\u001dapp me", "app"], // U+001D
  ["98765\u008543210", "phone"], // U+0085
  ["9\u00858\u00857\u00856\u00855\u00854\u00853\u00852\u00851\u00850", "phone"], // U+0085
  ["pay me dir\u0085ectly", "phrase"], // U+0085
  ["asha.r\u0085@gmail.com", "email"], // U+0085
  ["whats\u0085app me", "app"], // U+0085
  ["98765\u200e43210", "phone"], // U+200E
  ["9\u200e8\u200e7\u200e6\u200e5\u200e4\u200e3\u200e2\u200e1\u200e0", "phone"], // U+200E
  ["pay me dir\u200eectly", "phrase"], // U+200E
  ["asha.r\u200e@gmail.com", "email"], // U+200E
  ["whats\u200eapp me", "app"], // U+200E
  ["98765\u200f43210", "phone"], // U+200F
  ["9\u200f8\u200f7\u200f6\u200f5\u200f4\u200f3\u200f2\u200f1\u200f0", "phone"], // U+200F
  ["pay me dir\u200fectly", "phrase"], // U+200F
  ["asha.r\u200f@gmail.com", "email"], // U+200F
  ["whats\u200fapp me", "app"], // U+200F
  ["98765\u202a43210", "phone"], // U+202A
  ["9\u202a8\u202a7\u202a6\u202a5\u202a4\u202a3\u202a2\u202a1\u202a0", "phone"], // U+202A
  ["pay me dir\u202aectly", "phrase"], // U+202A
  ["asha.r\u202a@gmail.com", "email"], // U+202A
  ["whats\u202aapp me", "app"], // U+202A
  ["98765\u202c43210", "phone"], // U+202C
  ["9\u202c8\u202c7\u202c6\u202c5\u202c4\u202c3\u202c2\u202c1\u202c0", "phone"], // U+202C
  ["pay me dir\u202cectly", "phrase"], // U+202C
  ["asha.r\u202c@gmail.com", "email"], // U+202C
  ["whats\u202capp me", "app"], // U+202C
  ["98765\u202e43210", "phone"], // U+202E
  ["9\u202e8\u202e7\u202e6\u202e5\u202e4\u202e3\u202e2\u202e1\u202e0", "phone"], // U+202E
  ["pay me dir\u202eectly", "phrase"], // U+202E
  ["asha.r\u202e@gmail.com", "email"], // U+202E
  ["whats\u202eapp me", "app"], // U+202E
  ["98765\u206643210", "phone"], // U+2066
  ["9\u20668\u20667\u20666\u20665\u20664\u20663\u20662\u20661\u20660", "phone"], // U+2066
  ["pay me dir\u2066ectly", "phrase"], // U+2066
  ["asha.r\u2066@gmail.com", "email"], // U+2066
  ["whats\u2066app me", "app"], // U+2066
  ["98765\u206943210", "phone"], // U+2069
  ["9\u20698\u20697\u20696\u20695\u20694\u20693\u20692\u20691\u20690", "phone"], // U+2069
  ["pay me dir\u2069ectly", "phrase"], // U+2069
  ["asha.r\u2069@gmail.com", "email"], // U+2069
  ["whats\u2069app me", "app"], // U+2069
  ["98765\u061c43210", "phone"], // U+061C
  ["9\u061c8\u061c7\u061c6\u061c5\u061c4\u061c3\u061c2\u061c1\u061c0", "phone"], // U+061C
  ["pay me dir\u061cectly", "phrase"], // U+061C
  ["asha.r\u061c@gmail.com", "email"], // U+061C
  ["whats\u061capp me", "app"], // U+061C
  ["98765\u180e43210", "phone"], // U+180E
  ["9\u180e8\u180e7\u180e6\u180e5\u180e4\u180e3\u180e2\u180e1\u180e0", "phone"], // U+180E
  ["pay me dir\u180eectly", "phrase"], // U+180E
  ["asha.r\u180e@gmail.com", "email"], // U+180E
  ["whats\u180eapp me", "app"], // U+180E
  ["98765\u206143210", "phone"], // U+2061
  ["9\u20618\u20617\u20616\u20615\u20614\u20613\u20612\u20611\u20610", "phone"], // U+2061
  ["pay me dir\u2061ectly", "phrase"], // U+2061
  ["asha.r\u2061@gmail.com", "email"], // U+2061
  ["whats\u2061app me", "app"], // U+2061
  ["98765\u206243210", "phone"], // U+2062
  ["9\u20628\u20627\u20626\u20625\u20624\u20623\u20622\u20621\u20620", "phone"], // U+2062
  ["pay me dir\u2062ectly", "phrase"], // U+2062
  ["asha.r\u2062@gmail.com", "email"], // U+2062
  ["whats\u2062app me", "app"], // U+2062
  ["98765\u206343210", "phone"], // U+2063
  ["9\u20638\u20637\u20636\u20635\u20634\u20633\u20632\u20631\u20630", "phone"], // U+2063
  ["pay me dir\u2063ectly", "phrase"], // U+2063
  ["asha.r\u2063@gmail.com", "email"], // U+2063
  ["whats\u2063app me", "app"], // U+2063
  ["98765\u206443210", "phone"], // U+2064
  ["9\u20648\u20647\u20646\u20645\u20644\u20643\u20642\u20641\u20640", "phone"], // U+2064
  ["pay me dir\u2064ectly", "phrase"], // U+2064
  ["asha.r\u2064@gmail.com", "email"], // U+2064
  ["whats\u2064app me", "app"], // U+2064
  ["98765\u115f43210", "phone"], // U+115F
  ["9\u115f8\u115f7\u115f6\u115f5\u115f4\u115f3\u115f2\u115f1\u115f0", "phone"], // U+115F
  ["pay me dir\u115fectly", "phrase"], // U+115F
  ["asha.r\u115f@gmail.com", "email"], // U+115F
  ["whats\u115fapp me", "app"], // U+115F
  ["98765\u316443210", "phone"], // U+3164
  ["9\u31648\u31647\u31646\u31645\u31644\u31643\u31642\u31641\u31640", "phone"], // U+3164
  ["pay me dir\u3164ectly", "phrase"], // U+3164
  ["asha.r\u3164@gmail.com", "email"], // U+3164
  ["whats\u3164app me", "app"], // U+3164
  ["98765\uffa043210", "phone"], // U+FFA0
  ["9\uffa08\uffa07\uffa06\uffa05\uffa04\uffa03\uffa02\uffa01\uffa00", "phone"], // U+FFA0
  ["pay me dir\uffa0ectly", "phrase"], // U+FFA0
  ["asha.r\uffa0@gmail.com", "email"], // U+FFA0
  ["whats\uffa0app me", "app"], // U+FFA0
  ["98765\u280043210", "phone"], // U+2800
  ["9\u28008\u28007\u28006\u28005\u28004\u28003\u28002\u28001\u28000", "phone"], // U+2800
  ["pay me dir\u2800ectly", "phrase"], // U+2800
  ["asha.r\u2800@gmail.com", "email"], // U+2800
  ["whats\u2800app me", "app"], // U+2800
  ["98765\ufe0f43210", "phone"], // U+FE0F
  ["9\ufe0f8\ufe0f7\ufe0f6\ufe0f5\ufe0f4\ufe0f3\ufe0f2\ufe0f1\ufe0f0", "phone"], // U+FE0F
  ["pay me dir\ufe0fectly", "phrase"], // U+FE0F
  ["asha.r\ufe0f@gmail.com", "email"], // U+FE0F
  ["whats\ufe0fapp me", "app"], // U+FE0F
  ["98765\udb40\udc4143210", "phone"], // U+E0041
  [
    "9\udb40\udc418\udb40\udc417\udb40\udc416\udb40\udc415\udb40\udc414\udb40\udc413\udb40\udc412\udb40\udc411\udb40\udc410",
    "phone",
  ], // U+E0041
  ["pay me dir\udb40\udc41ectly", "phrase"], // U+E0041
  ["asha.r\udb40\udc41@gmail.com", "email"], // U+E0041
  ["whats\udb40\udc41app me", "app"], // U+E0041
  ["98765\ud834\udd7343210", "phone"], // U+1D173
  [
    "9\ud834\udd738\ud834\udd737\ud834\udd736\ud834\udd735\ud834\udd734\ud834\udd733\ud834\udd732\ud834\udd731\ud834\udd730",
    "phone",
  ], // U+1D173
  ["pay me dir\ud834\udd73ectly", "phrase"], // U+1D173
  ["asha.r\ud834\udd73@gmail.com", "email"], // U+1D173
  ["whats\ud834\udd73app me", "app"], // U+1D173
  ["98765\u034f43210", "phone"], // U+034F
  ["9\u034f8\u034f7\u034f6\u034f5\u034f4\u034f3\u034f2\u034f1\u034f0", "phone"], // U+034F
  ["pay me dir\u034fectly", "phrase"], // U+034F
  ["asha.r\u034f@gmail.com", "email"], // U+034F
  ["whats\u034fapp me", "app"], // U+034F
  ["98765\u200b43210", "phone"], // U+200B
  ["9\u200b8\u200b7\u200b6\u200b5\u200b4\u200b3\u200b2\u200b1\u200b0", "phone"], // U+200B
  ["pay me dir\u200bectly", "phrase"], // U+200B
  ["asha.r\u200b@gmail.com", "email"], // U+200B
  ["whats\u200bapp me", "app"], // U+200B
  // Fifth review M2/M3: misspellings, look-alikes, letters spaced out, cash, fee avoidance, settling outside.
  ["pay me d1rect, cash on meeting", "phrase"],
  ["direct paymnt only", "phrase"],
  ["p a y me directly", "phrase"],
  ["pay me dirrectly", "phrase"],
  ["directt payment pls", "phrase"],
  ["pay me d.i.r.e.c.t.l.y", "phrase"],
  ["pay me dirеctly", "phrase"],
  ["pay me dir3ctly", "phrase"],
  ["pay me in cash", "phrase"],
  ["I'll pay you in person", "phrase"],
  ["pay me straight", "phrase"],
  ["pay you by hand", "phrase"],
  ["pay me straight, skip rentmate fees", "phrase"],
  ["let's avoid the commission, cash on the day", "phrase"],
  ["why give rentmate 20%? cash is better", "phrase"],
  ["cancel the booking and I'll give you cash", "phrase"],
  ["let's settle outside", "phrase"],
  ["we can do it off-app", "phrase"],
  ["bypass rentmate fee pls", "phrase"],
  ["skip the app fee and pay me", "phrase"],
  ["cut out the middleman", "phrase"],
  ["without rentmate commission it's cheaper", "phrase"],
  ["don't pay the app any commission", "phrase"],
  ["let's do it off the app", "phrase"],
  ["settle the rest offline", "phrase"],
  ["payment between us only", "phrase"],
  ["cancel it and I'll pay you cash", "phrase"],
  ["just transfer the money to me personally", "phrase"],
  ["jk, cash when we meet", "phrase"],
  ["send the amount to me directly", "phrase"],
  ["cash on the day is fine", "phrase"],
  ["d1rect payment is better", "phrase"],
  ["direct paymnt is better", "phrase"],
  ["pay me straight, skip rentmate fees", "phrase"],
  ["p a y me directly", "phrase"],
  // Fifth-review remediation: ordinary booking and payment messages that must stay allowed.
  ["The price is 750, 900 or 1200 depending on hours", null],
  ["My budget is 1500 to 2000", null],
  ["It costs ₹900 per hour", null],
  ["2 hours = 1600 tokens right?", null],
  ["I paid 1200 for 2 hours, room 305", null],
  ["Table 4 for 2 people at 7 pm", null],
  ["Booking #12 confirmed for 3 pm", null],
  ["Meet at gate 3, 2nd floor", null],
  ["Pin code 411001", null],
  ["Flat 1204, tower 7, sector 62", null],
  ["See you at 5", null],
  ["Can we do 6:30 pm instead of 7?", null],
  ["Let's meet on 12/12/2026 at 7.30 pm", null],
  ["I'll be there in 10 minutes", null],
  ["We are 3 people, table 9", null],
  ["My order number is 4821", null],
  ["I have 2000 tokens left", null],
  ["It was 450 for coffee and 300 for snacks", null],
  ["Platform 2, coach B4, seat 36", null],
  ["Room 1203 at the hotel lobby please, not the room", null],
  ["The movie starts at 9:15 pm, hall 4", null],
  ["Is 120 tokens per hour fine?", null],
  ["I can do 60, 90 or 120 minutes", null],
  ["Bus 335E at 8:05", null],
  ["Exit gate 2, near pillar 14", null],
  ["I'll book 2 hours on Saturday 14th", null],
  ["Rating 4.8 from 120 reviews, nice!", null],
  ["Score was 3-1 last night", null],
  ["We walked 12000 steps today", null],
  ["It's 25 degrees, carry a jacket", null],
  ["Address: 221B, 4th cross, 6th main", null],
  ["Order 98 is ready", null],
  ["My age is 29", null],
  ["Total 3 x 450 = 1350", null],
  ["Coffee 250, cake 180, total 430", null],
  ["Call starts in 5 min on the app", null],
  ["Let's split it 50 50 in the app", null],
  ["Year 2019 was great", null],
  ["Highway 48 has traffic", null],
  ["Parking level B2, slot 117", null],
  ["Can I pay you directly via the RentMate app?", null],
  ["I don't mind direct payment through the app", null],
  ["Is direct booking possible in the app on Sunday?", null],
  ["Is direct payment through the app safe?", null],
  ["Can I make a direct booking through the RentMate app tomorrow? 🙂", null],
  ["Please pay through the app only", null],
  ["I'll pay in the app after the booking is accepted", null],
  ["How do I pay with tokens?", null],
  ["Do you accept token payments in the app?", null],
  ["Is there a cancellation fee?", null],
  ["What is the platform fee for a 2 hour booking?", null],
  ["Does RentMate take a commission from you?", null],
  ["How much is the booking fee?", null],
  ["I'll pay you straight away through the app", null],
  ["Can I tip you in the app?", null],
  ["Is the payment refunded if I cancel?", null],
  ["If I cancel the booking do I get cash back?", null],
  ["Can I cancel the booking and get my tokens back?", null],
  ["The app says payment pending, is that ok?", null],
  ["I topped up 500 tokens", null],
  ["Payment done in the app ✅", null],
  ["Thanks for accepting the booking!", null],
  ["Please accept the booking request", null],
  ["I sent the booking request for 4 pm", null],
  ["Can we extend the booking by 1 hour in the app?", null],
  ["Is it ok if I pay the remaining amount in the app later?", null],
  ["Let's keep everything in the app, it's safer", null],
  ["I prefer paying through RentMate", null],
  ["The app fee is fair", null],
  ["How does the RentMate wallet work?", null],
  ["Can we meet outside the cafe?", null],
  ["I'll wait outside the mall entrance", null],
  ["Let's meet at Starbucks, MG Road", null],
  ["The cafe is on the 1st floor", null],
  ["Meet me near the metro exit 3", null],
  ["I'm wearing a blue shirt", null],
  ["I'll come by auto", null],
  ["Running 5 minutes late, sorry!", null],
  ["Reached, I'm at the counter", null],
  ["Is the place pet friendly?", null],
  ["Turn off app notifications if they bother you", null],
  ["The app crashed, reopening", null],
  ["Can you share the location in the app chat?", null],
  ["Use the in-app call if you can't find me", null],
  ["Let's do a video call in the app first", null],
  ["Hi! How are you?", null],
  ["Good morning 🙂", null],
  ["Thanks, see you then!", null],
  ["ok 👍\ufe0f", null],
  ["Haha that's funny", null],
  ["I love that movie", null],
  ["Have you been to Goa?", null],
  ["What do you like to do on weekends?", null],
  ["I'm a software engineer", null],
  ["I teach maths to class 9 students", null],
  ["My dog's name is Bruno", null],
  ["Coffee or tea?", null],
  ["I'm vegetarian", null],
  ["Happy birthday!", null],
  ["Congrats on your new job", null],
  ["हम कल मिल\u0947\u0902ग\u0947", null],
  ["आप क\u0948स\u0947 ह\u0948\u0902?", null],
  ["Kal milte hain", null],
  ["Theek hai, 5 baje", null],
  ["Aap kahan ho?", null],
  ["مرحبا كيف حالك", null],
  ["Привет, как дела?", null],
  ["👨\u200d👩\u200d👧 family day 🎉", null],
  ["Bonjour! Ça va?", null],
  ["¿Qué tal?", null],
  ["I'm settling into my new flat", null],
  ["We can settle this tomorrow over coffee", null],
  ["The deal at the shop was good", null],
  ["Let's cut the cake at 8", null],
  ["Avoid the crowd at the main gate", null],
  ["I skipped breakfast", null],
  ["We can save on travel if we meet in the middle", null],
  ["Skip the queue, I have tickets", null],
  ["No fee for kids at the museum", null],
  ["Why pay more for parking? There is free parking nearby", null],
  ["Direct me to the right entrance please", null],
  ["The bus goes direct to the station", null],
  ["Directions are in the app map", null],
  ["I'll pay for the parking", null],
  ["You can pay at the counter for the snacks", null],
  ["My cash is at home, I'll use the app", null],
  ["The ATM is outside, I'll get cash for the auto", null],
  ["I'll pay the auto driver in cash", null],
  ["Cash or card for the movie tickets? I'll use card", null],
  ["Personally I prefer mornings", null],
  ["I'm a straight forward person", null],
  ["Straight from work, so a bit tired", null],
  ["Pay attention to the signs", null],
  ["Let's play a game", null],
  ["My payday is next week", null],
  ["The app said 'payment successful'", null],
  ["Thanks for the great time!", null],
  ["Please rate me in the app", null],
  ["I left a review", null],
  ["Bye, take care", null],
  ["Is the booking on 5th or 6th?", null],
  ["3rd floor, flat 302", null],
  ["I'm 5 ft 9", null],
  ["It's 2 km from the station", null],
  ["We have 15 minutes left", null],
  ["Call me Asha", null],
  ["Text me when you reach, in the app chat", null],
  ["My name is Rahul", null],
  ["Nice to meet you", null],
  ["You can find me at the entrance", null],
  ["I'll bring cash for the auto when we meet", null],
  ["Do you take cash at the cafe? I forgot my card", null],
  ["Transfer done in the app", null],
  ["I'll send the booking request now", null],
  ["Hand me the menu when we meet 😄", null],
  // Accepted false positive (also refused by version 8): three space-separated amounts reading as a mobile number.
  ["750 900 1200", "phone"],
];
