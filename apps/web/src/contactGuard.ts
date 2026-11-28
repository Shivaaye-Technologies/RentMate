/**
 * Off-platform contact details are not allowed anywhere members write (founder rule: no number sharing, no
 * WhatsApp or usernames, no outside payments). The database enforces this (private.contact_info in
 * supabase/migrations/20261128090000_contact_info_guard.sql); this copy lets the apps explain it before sending.
 * Both are tested against CONTACT_EXAMPLES so they stay in step.
 */
export type ContactKind = "phone" | "email" | "handle" | "link" | "app" | "phrase";

const DIGIT_WORDS =
  "zero|one|two|three|four|five|six|seven|eight|nine|oh|shunya|ek|teen|char|paanch|panch|chhe|saat|aath|nau";
const APPS = new RegExp(
  "(^|[^a-z0-9])(whats ?app|whatsap|watsapp|watsap|wtsp|telegram|t\\.me|wa\\.me|insta(gram)?|insta id|ig id|" +
    "snap ?chat|snap id|facebook (id|pe|par|profile)|fb id|signal app|skype|discord|imo app|line id|wechat|kik|" +
    "paytm|phone ?pe|gpay|google ?pay|upi( id)?|bhim)(?![a-z0-9])",
);
const PHRASES = new RegExp(
  "(^|[^a-z0-9])((my|mera|meri|mere|apna|apni|your|tera|tumhara|aapka|mobile|phone|contact|cell|whatsapp) ?" +
    "(no|num|number|nmbr|nambar|numbr)(?![a-z0-9])|number ?(do|dedo|de do|bhejo|send|share|please|pls|plz)(?![a-z0-9])" +
    "|call me (on|at)(?![a-z0-9])|text me (on|at)(?![a-z0-9]))" +
    "|नंबर|नम्बर|व्हाट्सएप|व्हाट्सऐप|इंस्टा|टेलीग्राम",
);

/** The kind of contact detail found, or null. `strict: false` (job titles) skips app names and phrases. */
export function findContactInfo(text: string | null | undefined, strict = true): ContactKind | null {
  const t = (text ?? "").toLowerCase();
  if (!t) return null;
  const joined = t.replace(/([0-9])[\s().+/_-]+(?=[0-9])/g, "$1");
  if (/(^|[^0-9])(\+?91|0)?[6-9][0-9]{9}([^0-9]|$)/.test(joined) || /[0-9]{11,}/.test(joined)) return "phone";
  if (new RegExp(`((^|[^a-z0-9])(${DIGIT_WORDS})(?![a-z0-9])[\\s,.-]*){7,}`).test(t)) return "phone";
  if (/[a-z0-9._%+-]{2,}@[a-z0-9-]{2,}/.test(t)) return "email";
  if (/(^|[^a-z0-9])@[a-z0-9_.]{3,}/.test(t)) return "handle";
  if (
    /(https?:\/\/|www\.|(^|[^a-z0-9])[a-z0-9-]+\.(com|in|net|org|co|me|io|app|link|ly|gg|xyz|info|site|online|bio)(?![a-z0-9]))/.test(
      t,
    )
  )
    return "link";
  if (!strict) return null;
  if (APPS.test(t)) return "app";
  if (PHRASES.test(t)) return "phrase";
  return null;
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
