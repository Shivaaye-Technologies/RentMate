# Contact-detail filter policy

RentMate keeps conversations and payments inside the app, so members stay protected (in-app calls, token holds,
reports and SOS). The filter refuses contact details and attempts to move off the platform, on the **server**
(`private.contact_info`, `private.reject_split_contact`) for the booking chat and the dating chat on both apps. The
apps run the same rules first (`apps/web/src/contactGuard.ts`) only to explain a refusal before sending.

## What is always refused

| Kind                    | Examples                                                                                                                                                                                                                                                                                                                                                                                                         |
| ----------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone numbers           | `98765 43210`, `9 8 7 6 5 - 4 3 2 1 0`, `98765 432l0`, spelled-out digits, invisible characters between digits; since version 9 also stray digits around the number (`at 7 9876543210`), any script's digits and digit-only messages split by other messages                                                                                                                                                     |
| Emails and UPI IDs      | `asha@gmail.com`, `asha at gmail dot com`, `asha@okaxis`                                                                                                                                                                                                                                                                                                                                                         |
| Handles and links       | `@asha_r`, `asha.in`, `wa.me/...`                                                                                                                                                                                                                                                                                                                                                                                |
| Outside apps            | WhatsApp, Telegram, Instagram, Snapchat and payment apps, with common misspellings (`telegrm`, `snapchet`) and shorthands with a handle (`tg asha_r`, `ig: asha.reads`)                                                                                                                                                                                                                                          |
| Moving off the platform | "let's talk outside the app", "pay me directly", "direct payment please", "move to personal chat"                                                                                                                                                                                                                                                                                                                |
| Split messages          | The sender's own last 5 text messages from the last 15 minutes in the same conversation are read together with the new one: "98765" then "43210" is refused. Since version 9 one lock per conversation serialises checking and storing, and `created_at` is set under it, so the stored order is the order checked: two halves sent at the same moment cannot both pass, in either order that reads as a number. |

## Context rules (version 5)

Version 4 matched some words regardless of context and refused ordinary messages. Version 5 classifies by context:

| Rule                                                     | Refused                                                                                                                                                                                          | Allowed                                                                                                                                                                                                                                                                       | Why                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| -------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct payment or booking, "pay me directly" (version 8) | "direct booking is better", "I hate direct payment through the app", "Cash beats direct payment through the app", "direct payment through the app is way too expensive", "direct payment please" | "Can I pay you directly via the RentMate app?", "I don't mind direct payment through the app", "Is direct booking possible in the app on Sunday?", "Direct payment through the app, right?", "direct payment through the app 👍", "Kya direct booking app mein ho sakti hai?" | Also caught written together or in the plural ("directpayment", "direct payments"). Allowed only when the **whole sentence unit** is an in-app payment sentence built from short lists of allowed words: [greeting] [lead-in such as "can I", "I don't mind", "is it possible to"] PHRASE [up to three words] IN-APP ("via the RentMate app", "in the app's wallet", "app se") [noun] [time such as "on Sunday"] [state such as "is safe", "works for me"] [courtesy such as "please", ", right"] [. ! ?] [🙂 👍 🙏] [courtesy follow-up]. Any other word before or after the phrase means no exemption, so negative, rejecting, sarcastic and dismissive wording needs no word list of its own (versions 6 and 7 used lists and were reworded around). A negation of the app anywhere ("not through the app", "skip the app") cancels every exemption. |
| "add/follow/reach me on ..."                             | "follow me on my page", "add me on gram"                                                                                                                                                         | "follow me on the map", "add me on the booking", "reach me on the in-app call"                                                                                                                                                                                                | Allowed when the next words name something inside the app (map, booking, app, chat, call, route, location, calendar).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| "tele"                                                   | "message me on tele", "chat on tele?"                                                                                                                                                            | "Saw it on tele last night", "The tele serial starts at 9"                                                                                                                                                                                                                    | In Indian English "tele" means television; it counts as Telegram only after a contact verb (chat, message, text, ping, add, find, reach, contact).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| "snap me ..."                                            | "snap me tonight", "snap me your id"                                                                                                                                                             | "snap me a photo of the menu", "snap me the menu please"                                                                                                                                                                                                                      | Allowed when it asks for a photo, picture, selfie, menu or view.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| "personal chat/id"                                       | "let's move to personal chat", "what's your personal number"                                                                                                                                     | "This is a personal chat", "Please keep personal chats kind"                                                                                                                                                                                                                  | Refused with possession ("my/your personal ...") or a move ("to/on personal chat"), not as a description.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| "outside/without the app"                                | "meet outside the app", "continue without rentmate"                                                                                                                                              | "We met outside the app store", "We can continue without the app glitches now"                                                                                                                                                                                                | Not triggered when the app word is part of another noun (app store, app glitches, app update, app issues).                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

An in-app mention never excuses other contact details: "direct payment through the app or gpay me" is still
refused for the payment app, and a phone number is refused wherever it appears.

## Ambiguous messages and trade-offs

- **Normalisation (version 8).** Before any rule, both the apps and the database fold compatibility forms and accents
  (NFKD, combining marks removed, NFKC: "ｄírect" reads "direct"), remove invisible characters, and turn every run of
  whitespace (spaces, tabs, line breaks, no-break and ideographic spaces) into one space. The rules then run twice: on
  that text, and on a reading where `- _ | / \ · •` between letters are spaces ("direct-payment", "pay_me_directly").
  Either reading is enough to refuse. Phone, email, handle and link rules are unchanged.
- **Accepted false refusals in the review corpus.** "Is direct booking available for Sunday?" is refused: no in-app
  context. "75,000 or 90,000 for the full day?" is read as a phone number (predates version 4). "Can you pay me
  directly in the app or should I request it?" is refused since version 7: "or should I ..." after the in-app wording
  has the same shape as "... or should I pay cash?".
- **Version 8 refuses wording outside the short lists**, for example "lol yes, pay me directly in the app", "haha ok,
  direct booking through the app", "Can I do a direct booking through the app for my friend?" or an unlisted emoji. The
  member can rephrase. The lists are of allowed words on purpose: a list of negative words can always be reworded
  around.
- **Split messages (version 8).** The rolling check (the sender's last 5 text messages from the last 15 minutes) joins
  the messages of one **turn** with one separator and separates turns with another; a turn ends when someone else in
  the conversation sends a text message. Neither separator can be typed by a member (both become spaces). Within a
  turn, a message containing the payment phrase opens a unit that the following messages join, punctuation or not:
  the unit stays exempt only if each following message is another in-app payment sentence or courtesy only ("Thanks!",
  "ok 👍", "See you at 5", "please"). So "direct payment through the app." then "is way too expensive", "sucks" or
  "nope" is refused (version 7 let a full stop end the unit). A payment phrase split across two messages ("Can I pay
  you" then "directly in the app?") is judged as one sentence. Messages before the payment message are judged on
  their own, so earlier small talk never blocks an in-app question.
- **Trade-off: until the other person replies,** an unrelated message after an in-app payment message in the same
  turn is refused ("Is direct payment through the app safe?" then "add me on the booking please"). The member is told
  why and can send it after a reply, or put everything in one message.
- **Known residuals (version 8).** Still allowed: a negative lead-in sent as its own message before the payment
  message ("I hate" then "direct payment through the app"); digits for letters ("d1rect"), misspellings ("paymnt") and
  letters spaced out ("p a y me directly"); sarcasm with no marker ("direct payment through the app is totally safe");
  and anything said after the other person replies. These carry no contact detail; reports and moderation are the
  backstop.

- **Refuse when the only reading that makes sense is off-platform.** "direct booking is better" is refused, though a
  member may simply mean booking without a long chat. The member is told why and can rephrase ("I'll book through
  the app"). A wrongly refused message costs a rephrase; a missed contact exchange can expose a member to an
  unprotected meeting or payment.
- **Allow when the in-app reading is explicit.** "Is direct payment through the app safe?" is allowed: the in-app
  context is stated and nothing in the message is a contact detail.
- **Evasion through vague wording stays possible**, for example "find me where the birds are blue". No text filter can
  close this without blocking ordinary speech. Reports, blocking and moderator review are the backstop.
- **The split check reads the sender's own recent messages in that conversation,** and since version 8 only whether
  someone else sent a text message between them (its time, never its text). It stores nothing and never changes or
  deletes earlier messages. A split spread over more than 5 messages or 15 minutes is not joined, by design, to keep
  the check bounded.
- **Version 9 (fifth independent review of c116128).**
  - **One normalisation** (`private.contact_normalise`, `normalise` in `apps/web/src/contactGuard.ts`; the website and
    Android share the module): NFKD, combining marks removed, NFKC, lower case; every Unicode decimal digit (all
    scripts) and the Unicode 16 outlined letters and digits become ASCII; common Cyrillic and Greek look-alikes become
    Latin letters; characters that render as nothing are removed (format controls, bidi marks and isolates, the
    Arabic letter mark, Mongolian vowel separator and variation selectors, Hangul and half-width fillers, the blank
    Braille cell, variation selectors, tag characters, C0 and C1 control characters except the two split separators);
    every run of whitespace is one space. Normalisation is for checking only: the stored message is exactly what was
    sent. For every code point in U+0001–U+2FFFF and U+E0000–U+E01FF the apps and PostgreSQL 16 differ only in 61
    case mappings of scripts newer than the database's Unicode tables, none of which produces a character any rule
    reads (tested).
  - **Phone numbers as digit groups.** Digits separated by spaces, dots, dashes, brackets, slashes, `#` or commas are
    read as groups; a mobile number may start and end at any group boundary, so stray digits around it no longer hide
    it ("at 7 9876543210", "9876543210 5", "1-9876543210"). In the split check, messages that are only digits are also
    read together whatever was sent between them ("98765", "ok", "so", "yes", "43210").
  - **More ways to say "pay me directly".** Common misspellings ("dirrectly", "d1rect", "directt", "paymnt", "pymnt"),
    letters spaced out ("p a y", "d.i.r.e.c.t.l.y"), paying in cash, in person, by hand or "straight" (not "straight
    away through the app"), and within one turn a word split across messages ("pay me di" then "rectly").
  - **Fee avoidance and settling outside.** Skipping, avoiding or bypassing RentMate's fee or commission, "cut out the
    middleman", "why give RentMate 20%", cancelling a booking for cash, settling, paying or dealing outside, offline,
    off-app or between us, transferring money personally, and "cash on the day"/"cash when we meet". A question about
    a fee inside the app ("Is there a cancellation fee?", "How much is the booking fee?") is allowed.
  - **One authoritative order.** The split check takes one lock per conversation (both participants) and the chat
    trigger sets `created_at` to the clock time under it, later than every message already stored. The lock is held
    until commit, so the order stored is exactly the order checked. Version 8 stamped the transaction's start, which
    could predate the lock, so two simultaneous halves were sometimes stored in the opposite order to the one checked
    (the fifth review saw "98765 | 43210" both stored in 4 of 60 tries).
  - **The split check never switches itself off.** Every run of recent messages ending with the new one is checked;
    the new message is refused when it completes a contact detail that the same run without it did not contain.
    Version 8 checked only the whole window, so once it already read as a contact detail nothing more was refused.
- **Version 9 trade-offs (accepted false refusals).** Three space-separated amounts that read as a 10-digit mobile
  number ("750 900 1200", or the three as separate messages) are refused, as in version 8: write "750, 900, 1200" or
  "₹750 ₹900 ₹1200". "Can I pay you in cash or through the app?" and "I'll pay you in person" are refused. A misspelt
  in-app question ("Can I pay you dirrectly in the app?") is refused; only the exact spellings can be exempt. Within one
  turn, "Whats" then "app do you use?" reads as "whatsapp". The member is told why and can rephrase.
- **Known residuals (version 9).** Still allowed: a negative lead-in sent as its own message before an in-app payment
  message ("I hate" then "direct payment through the app"); sarcasm with no marker or with an allowed emoji ("Direct
  payment through the app? 😀😀"); a remark after the other person replies ("nope lol"); misspellings in a different
  word order ("pymnt direct"); a split spread over more than 5 messages or 15 minutes; digits sent in the opposite
  order ("43210" then "98765"); and vague wording. These carry no contact detail except the last three; reports and
  moderation are the backstop.
- **Version 10 (sixth independent review of 3a842f2).** Migration `20261205180000`; the website and Android share
  `apps/web/src/contactGuard.ts`, and every rule's regular expression is exported as a `*_SOURCE` string that the
  migration uses verbatim (`apps/web/src/contactGuardV10.test.ts` checks this). The v9 conversation lock, `created_at`
  under the lock and the suffix split check are unchanged.
  - **Any separator between digit groups.** Every character that is not an ASCII letter or digit, `+`, a comma or a
    currency symbol separates digit groups like a space: punctuation of any script (`:` `;` `*` `|` `~` `=` quotes,
    `!` `?` `&` `^` `%` brackets, `\`, backticks, `→` `•` `·` `—` `–` `…` `×` `、`), repeated separators (`..`, `,,`,
    `--`, `__`, `//`) and emoji (`98765 🙂 43210`). A currency symbol between two digit groups also separates them
    (`98765$43210`, `98765 $43210`). Groups split by one or two short words are joined only when both have four or
    more digits, or one has three and the other six or more, so prices ("750 to 900 for 1200") stay apart. This is not
    "strip everything and concatenate": letters still end a number, and a mobile number must still be ten digits
    starting 6-9 (optionally after +91, 91 or 0) at group boundaries; other national and landline formats as before.
  - **Keycaps, enclosing and combining marks.** Enclosing marks and combining symbols (U+20D0–U+20FF, U+1AB0–U+1AFF,
    U+1DC0–U+1DFF, U+FE20–U+FE2F) are removed, and so is any combining mark directly after an ASCII letter or digit,
    for checking only: keycap digits (`9️⃣8️⃣…`), "pay me dir⃝ectly", "dir͂ectly". Combining marks after other letters
    are kept, so Hindi, Thai and Arabic vowel signs read as before.
  - **More look-alike letters.** 117 more code points map to Latin letters: small capitals and IPA letters
    (`ᴘᴀʏ ᴍᴇ ᴅɪʀᴇᴄᴛʟʏ`), regional indicator letters (🇵🇦🇾), Armenian, Cherokee and further Greek and Cyrillic
    look-alikes. The code point tables are generated from the same Unicode data for the apps and the SQL.
  - **Phrase and fee variants.** More misspellings ("direclty"), word orders ("directly pay me", Hinglish "me directly
    pay karo"), "pay to me directly", "cash only, no app", "not through the app, only cash", bank details or a bank
    transfer to a person (account number, NEFT/IMPS/RTGS, IFSC, "send it to my account"), settling or sorting the
    payment out privately, cancelling for cash in either order or with words between ("cancel on the app, I'll come
    anyway, pay cash", "cancel karo aur cash de dena"), "payment between us only", "I only take cash", the tip or the
    rest in cash, "don't book through the app", "skip the app", "don't tell RentMate", "off the books" and
    avoiding the fee as a suggestion or with an off-platform means. Words glued across turns are read for these too.
  - **In-app payment apps.** A payment app named as a way to pay inside RentMate ("Is the UPI option in the app
    working?", "Can I top up tokens with GPay?", "Does the app accept Paytm?") is allowed when no one's ID, number or
    "pay me on ..." appears and nothing points to another app ("the app called Paytm", "UPI is better", "jk").
- **Version 10 trade-offs (accepted false refusals).** Six of the sixth review's 121 ordinary messages contain a
  valid ten-digit mobile sequence and stay refused: "Order ID 7834 5612 90 for the cake", "PNR 8745 1236 90",
  "Bill: 650 + 900 + 1200 = 2750", "I owe 650 + 900 + 1200", "6 7 8 9 0 1 2 3 4 5 ka table" and
  "98 76 54 32 10 lol counting down" (and the same amounts as separate messages). Relaxing these would let the same
  digits through as a phone number. "Is the UPI option" sent alone (without "in the app") is refused as naming a
  payment app. The other 115 and every new ordinary booking, payment, parking, insurance, UPI, fee and cafe message in
  the corpus are allowed.
- **Known residuals (version 10).** A split spread over more than 5 of the sender's messages or 15 minutes is still
  not joined ("98765", five fillers, "43210"; ten one-digit messages), by design, to keep the check bounded; digits in
  the opposite order; "pymnt direct"; sarcasm with an allowed emoji; and a negative lead-in sent as its own message.
  One review probe ("Ⅸ Ⅷ", Roman numerals) contains no contact detail and is allowed.
- **Corrections to the version 10 text (seventh review).** Version 10 read spoken digits next to written ones only
  after three spoken digits in a row ("nine 8 seven 6 …" and "nine8765four3210" were allowed), and price lists such as
  "700 800 900 1000" or "750 / 900 / 1200 / 1500" were refused (a number could end at the separator inside the list).
  Version 11 fixes both.
- **Version 11 (seventh independent review of 529f90c).** Migration `20261207120000`; the rules it changes are
  generated from the module's `*_SOURCE` strings (`apps/web/src/contactGuardV11.test.ts` checks them verbatim, and
  `supabase/tests/contact_guard_v11.sql` sends the shared examples through the real trigger).
  - **Windowed numbers.** Up to four groups of two or more digits within 40 characters are read together whatever is
    written between them (letters, words, one letter, other separators): "98765x43210", "98765 something 43210",
    "987 then 654 then 3210", "first part 98765 and the rest is 43210". A run whose digits are exactly a mobile number
    (ten digits starting 6-9, optionally after 91 or 0) is refused unless two or more of its groups are amounts or
    labels: ending in 00 or 50; a currency symbol, `/-` or a unit after it (Rs, rupees, tokens, hours, people, km, …);
    a label before it (flat, PIN, booking, order, table, seat, room, …). Single digits ("at 7pm", "2 hours") take no
    part. One letter written directly between digits separates them like a space ("98765x43210").
  - **Separators inside amount lists.** A `#` (where a separator was) starts or ends a number only next to a single
    stray digit, so "700 800 900 1000" is not "8009001000"; "at 7 9876543210" and "9876543210 5" are still refused.
  - **Spoken digits.** Any spoken digit word next to a digit, spaced or glued ("nine 8", "nine8765four3210"), turns
    every spoken digit word into its digit; the Hindi "do" (2), "chaar" (4), "chhah"/"chah" (6) and "sunya" (0) are
    digit words. Away from digits "do", "teen" and "char" are ordinary words.
  - **Look-alikes from Unicode's table.** 824 more code points map to ASCII: Unicode UTS #39 `confusables.txt`
    (10.0.0, via the npm package `unicode-confusables` 0.1.1, vendored in `scripts/data/`) plus every Latin letter with
    a stroke, hook, bar or similar mark by its Unicode name ("đirectly", "ɗirectly", "direcŧly", insular "ꝺ"), and
    Armenian "ժ". One generated table (`scripts/gen-contact-lookalikes.py`) feeds both the app and the SQL. Indic
    scripts (U+0900–U+0DFF), Arabic and Hebrew are never rewritten.
  - **Fewer false refusals.** "bank account" alone ("my bank account was debited twice", "got blocked") is allowed;
    a transfer to a person, "to my account" or asking for someone's account is still refused. "We need cash. Any ATM
    nearby?" is allowed; "I only accept cash", "I need the payment in cash" and "we need cash from you" are refused.
  - **Bounded split check.** The split check reads the last 200 characters of each earlier message (from a word start),
    so a long conversation costs a bounded amount of work; a number split at the end of a long message is still joined.
- **Version 11 trade-offs (accepted false refusals).** Still refused on purpose, and all already refused by version
  10: "flat 9034, pin 560034" and "Booking 78345", "2 hours", "1500 tokens" sent as three messages (two digit groups of
  four or more across one or two short words), "PNR 8745123690" (a ten-digit mobile sequence) and "I owe 650 + 900 +
  1200" (exactly ten digits joined only by separators). "Bill: 650 + 900 + 1200 = 2750" is now allowed.
- **Known residuals (version 11).** Five or more two-digit groups split by words ("98 then 76 then 54 then 32 then
  10"); single digits each separated by a spaced letter ("9 a 8 b 7 c …"); homophones of digits ("nine ate seven six five for three to one zero"); a number disguised as two or more
  labelled amounts ("seat 98, coach 765, gate 43210"); and version 10's split residuals (more than 5 messages or 15
  minutes). All are in `docs/reviews/evidence/seventh-review-remediation-corpus.json` so a change is noticed.

- **Corrections to the version 11 text (eighth review).** Version 11 allowed off-platform bank requests ("bank account
  de do", "transfer to bank account", "ur bank account?", "which bank account should I send to?") although this
  document said asking for someone's account was refused, and it refused price lists with prices ending in 99 ("Options
  699, 799, 999 and 1299"); the claim that every accepted false refusal was already refused by version 10 was wrong for
  those. Version 12 fixes both.
- **Version 12 (eighth independent review of 1218fd1).** Migration `20261207190000`; changed rules are the module's
  `*_SOURCE` strings, checked verbatim by `apps/web/src/contactGuardV12.test.ts`, and `supabase/tests/contact_guard_v12.sql`
  sends the shared examples through the real trigger. App and database decisions were compared on 4,658 messages
  (every corpus, every shared example, 320 price lists, 1,800 generated attacks and fuzz): no difference.
  - **Bank accounts.** "bank account" (or bank/account details) is refused when written with a request or a transfer:
    another person's account ("your/ur/tera/aapka … account"), asking for one ("share", "send", "drop", "batao",
    "de do", "bhejo", "which/what/kaun sa … account"), or moving money into one ("transfer/send/deposit/pay/put … to/
    into/in … account", "account me/pe … bhej/transfer"). Without a request it is allowed only about one's own account's
    problems or a refund ("debited", "blocked", "failed", "refund", "block ho gaya") or about the app; otherwise (a bare
    "my bank account is SBI", "my account details: HDFC") it is refused as sharing bank details. "refund to my bank
    account please" and "the refund came to my bank account" are allowed; "send the refund to my bank account" is not.
  - **Cash.** "I need/want cash payment" is refused; "We need cash. Any ATM nearby?" is allowed.
  - **Price lists.** Three or more prices in a row (three or four digits ending in 0, 25, 75, 95, 99 or 49), separated
    only by punctuation, spaces or joining words (and, or, aur, ya, to, se, then, rs, …), are a price list and are never
    joined into a number; a round number of thousands (65000) is an amount wherever it stands. In the window, an amount
    is a group with a currency symbol, `/-`, a unit after it (rupees, tokens, hours, people, coins, points, sqft, …) or a
    label before it (flat, room, house, street, level, seat, …), or one ending in 00, 50, 99 or 49 (three or four digits)
    or 000, 500 or 999 (four to six); two amounts, or three or more prices, make a run a list.
  - **Remaining bypasses closed.** Up to five two-digit groups in the window ("98 then 76 then 54 then 32 then 10");
    two halves of four or more digits up to 120 characters apart unless either is labelled or both are round amounts;
    ten single digits, each at most 12 characters from the next ("9 then 8 then 7 …", "9 a 8 b 7 …"); a trailing single
    digit after a group of four or more ("98765 and also 4321 and 0"); words made only of spoken digits, written
    together or with doubled letters ("nineeightseven…", "ninee eightt sevenn …"), read as digits.
- **Version 12 trade-offs (accepted false refusals).** Refused on purpose: a comma list of five two-digit numbers that
  is exactly a mobile number ("Rooms 72, 81, 64, 55 and 90"); "flat 9034, pin 560034" (two groups of four or more
  across short words, refused since version 10); a ten-digit sequence such as "PNR 8745123690"; and a bank account
  named with no request and no problem ("my account details: HDFC"). Price lists whose prices have unusual endings
  (not 0, 25, 75, 95, 99 or 49) and no currency or unit, and whose three prices together are exactly a valid mobile
  number starting 6–9 within 40 characters, can still be refused: on 1,000 random such lists 166 were refused, against
  0 of the 320 realistic lists. Allowing them would let a phone number split into three groups through.
- **Known residuals (version 12).** Homophones of digits ("nine ate seven six five for three to one zero"); a number
  disguised as two or more labelled amounts ("seat 98, coach 765, gate 43210"); halves more than 120 characters apart;
  digit words with other letters mixed in; a number split into three or more groups that each end like a price
  (about 1 in 100 numbers can be split that way); and the split check's limits (more than 5 messages or 15 minutes).
  All are in the eighth-review corpus or described here so a change is noticed.

- **Historical messages are never re-checked or altered** when the rules change.

## Tests

- **Version 10.** `supabase/tests/contact_guard_v10.sql` checks all 1,199 shared examples up to
  `CONTACT_EXAMPLES_V10` on the database and sends `CONTACT_EXAMPLES_V10` (390 messages: the sixth review's separators,
  emoji, keycaps, combining marks, look-alikes, phrase and fee variants and its 121 ordinary messages, plus new
  ordinary and attack messages) through the real booking chat trigger, counting false negatives and false positives
  separately; it also sends the review's three real-trigger splits, keycap and three-way splits, a word split across
  the other participant's reply, a three-message cancel-for-cash arrangement and an ordinary two-person conversation,
  and checks that messages with keycaps and combining accents are stored exactly as sent.
  `apps/web/src/contactGuardV10.test.ts` checks the corpus
  (`docs/reviews/evidence/sixth-review-remediation-corpus.json`) in the apps and that every shared regular expression
  is in the migration. `scripts/test-contact-race.sh` now also races punctuation, emoji and keycap fragments, a word
  split mid-word and three-way fragments, and checks that the member's stored messages never read as a contact detail.
- **Version 9.** `supabase/tests/contact_guard_v9.sql` checks all shared examples up to `CONTACT_EXAMPLES_V9` on the
  database and sends `CONTACT_EXAMPLES_V9` (the fifth review's H1 examples, the 25-character corpus in five positions,
  misspellings, fee avoidance and 155 ordinary messages) through the real booking chat trigger one at a time, counting
  false negatives and false positives separately; it also checks that the stored message is unchanged, `created_at`
  is set under the lock for both participants, a stored contact sequence never switches the split check off, filler
  messages, stray digits and split words. `apps/web/src/contactGuardV9.test.ts` checks the same corpus
  (`docs/reviews/evidence/fifth-review-remediation-corpus.json`) in the apps and compares normalisation with the
  database for every code point. `scripts/test-contact-race.sh` sends simultaneous fragments through the real triggers
  (300 trials in CI, 2,400 locally) and checks that the stored order equals the checked order.
- **Version 8.** `supabase/tests/contact_guard_v8.sql` and `apps/web/src/contactGuardV4.test.ts` check all 476 shared
  examples on the database and in the apps (the fourth review's probes and 51 more). Through the real booking chat
  triggers, the suite sends 133 messages that must be refused (0 false negatives allowed), 52 that must send (0 false
  positives allowed) and the 4 documented residuals, and checks punctuated split continuations, a reply ending the
  turn, the 15-minute window, phone splits across turns, the lock, and that the helpers are not executable by API
  roles. `scripts/test-db-postgres.sh` (`npm run test:db:postgres`) runs the contact suites on a real PostgreSQL
  server; `scripts/test-db-concurrency.sh` case 18 sends a punctuated continuation at the same moment.
- **Version 7.** `supabase/tests/contact_guard_v7.sql` and `apps/web/src/contactGuardV4.test.ts` check all 366 shared
  examples on the database and in the apps, including the third review's 20 negative remarks, 40 more attempts
  (negation, rejection, sarcasm, clause boundaries, punctuation, misleading app references) and 19 legitimate
  messages. The suite also sends the 20 remarks and 9 legitimate messages through the real booking chat triggers,
  checks split continuations, the unforgeable message boundary, the split check's lock and that the helper functions
  are not executable by API roles. The corpus test requires zero allowed attacks and only the three accepted false
  refusals.
- **Version 6.** `supabase/tests/contact_guard_v6.sql` checks the 286 examples up to version 6 (one moved to version 7)
  and is also run against version 6 alone in the rollback rehearsal.

- **Shared examples.** 165 examples (`CONTACT_EXAMPLES` through `CONTACT_EXAMPLES_V5`) are checked against the
  database (`supabase/tests/contact_guard_v5.sql`) and the apps (`apps/web/src/contactGuardV4.test.ts`). They include
  the review's seven false positives, ordinary in-app conversation, and real attempts with punctuation, obfuscation,
  shorthand and misspellings.
- **Previous behaviour still holds.** The 121 examples up to version 4 are also checked on their own
  (`supabase/tests/contact_guard_v4.sql`), so the rollback rehearsal can verify version 4 alone. Both files are
  generated by `scripts/gen-contact-guard-v4-test.mjs`.
- **Real chat triggers.** `contact_guard_v5.sql` also sends the seven messages through the booking chat triggers, and
  refuses split invitations under the new rules ("follow me" then "on my page", "message me" then "on tele").
- **Split check and history.** The split check and the "earlier messages unchanged" guarantee are covered by
  `contact_guard_v4.sql` and `contact_guard_v5.sql`.
- **Simultaneous splits.** Two halves sent at the same moment: `scripts/test-db-concurrency.sh`, case 16.
