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

- **Corrections to the version 12 text (ninth review).** The figure "about 1 in 100 numbers" for price-shaped splits
  was wrong: the reviewer measured 2.0–2.5% for version 12. Labelled amounts were a much larger hole than this document
  said: "Rs 987, Rs 654, Rs 3210" or "987 tokens 654 tokens 3210 tokens" hid 99.7% of numbers, not only "seat 98, coach
  765, gate 43210". The 320 "realistic" price lists used only the endings version 12 accepted; on the reviewer's 3,000
  lists with varied endings version 12 refused 10.6% of those with other endings. A bank transfer was allowed whenever
  the word "app" appeared ("bank transfer instead of the app"). Version 13 replaces those rules.
- **Version 13 (redesign after the ninth independent review of 8f8eb18).** Migration `20261208090000`; the rules are the
  module's `*_SOURCE` strings and word lists, checked verbatim by `apps/web/src/contactGuardV13.test.ts`;
  `supabase/tests/contact_guard_v13.sql` sends the shared examples through the real trigger. App and database
  decisions were compared on every corpus, every shared example, the hold-out lists, joined conversations and fuzz
  (numbers below): no difference. A message costs about 13% more database time than version 12 (743 mixed messages:
  13.9 s against 12.3 s on local PostgreSQL 16).
  - **Phone numbers are runs of digit groups.** Every number in the text is a group. A run of consecutive groups whose
    digits together are exactly a phone number (a mobile starting 6–9, optionally after 91 or 0, or an 11-digit
    landline) is refused **however far apart the groups are and whatever is written between or around them**: labels,
    units and currency no longer exempt anything ("Rs 987, Rs 654, Rs 3210", "first 98, second 76, third 54, fourth 32,
    fifth 10", "9 is the first … 0 is last"). Two halves of four or more digits anywhere, in either order, are also
    read together when the text says how to join them (starts, ends, first, last, then, reverse, number, call …).
  - **Number words.** A second reading turns number words into digits: English digits, teens, tens ("ninety eight"),
    hundreds ("nine hundred zero three"), "double"/"triple"; romanised Hindi one-word numbers (ek … nau, das, gyarah …
    bees, tees, chalis, pachas, saath, sattar, assi, nabbe); Devanagari words for 0 to 99 (नौ, अट्ठानवे, …) and every
    script's digits; and English or Hindi words written together or with doubled letters ("ninetyeightseventysix",
    "ninee eightt"). "oh" is not read as zero ("Oh snap"); seven spoken digits in a row, "oh" included, are refused.
  - **The only exception: price lists.** A run of two or more groups that are all of a usual price shape is a price
    list: three digits ending in 0 or 9 or in 25, 75 or 95 (180, 729, 175); four ending in 0, 99, 49, 95, 25 or 75 (1200,
    8580, 1649); five ending in 000, 500, 999 or 499 (12000, 15999). Groups joined by a single dash or dot
    ("880-309-9210") are never a list. Amounts written "1,299", "1,29,999" or "799.00" are one group; clock times
    ("5:30") are times. A single digit written as a count or time ("1 hour", "7pm", "3 people", "5 baje") next to a
    longer number ends a run, so hourly rate tables ("6740 for 1 hour, 1120 for 2 hours, 7860 for 3 hours") send;
    ten counted single digits are still a number. Three or more groups that count up by one ("m8", "m9", … "m13";
    "spam 1", "spam 2", …) are counting, not a number.
  - **Across messages** (the split check's last 5 messages in 15 minutes) a run must start at the first number of a
    message and end at the last number of a message, so whole fragments join ("98765" then "43210", "first 98, then"
    then "76 54") but numbers in the middle of unrelated messages do not.
  - **Bank and cash.** Refused: asking for bank details or an account in any wording ("bank acc de do", "acc no
    bhejo", "bank info please", "banking details?", "bank deets?", "send bank acount"); someone else's bank or account
    ("ur acc details", "kis bank me account hai tumhara?"); money moved into an account ("send money to my SBI acc",
    "pay to my HDFC account", "mere account me daal do", "transfer kar dunga tere account mein", "send the refund to my
    bank account": refunds come through the app); money sent directly ("money transfer kar dunga directly"); cash for
    the other person ("cash dedunga milne pe", "cash only please", "I'll pay in cash", "cash chalega?", "let's settle
    in cash"); and NEFT, IMPS, RTGS, IFSC or a bank transfer unless it is about the app's wallet, names no one and
    nothing goes around the app ("instead of the app", "app ka fee bachega" cancel the exemption). Allowed: one's own
    account mentioned ("I closed my bank account last month", "My salary goes to my bank account on the 1st", "Does the
    app need my bank account?"), "refund to my bank account please", account problems, the app's wallet and cash for
    something else ("We need cash. Any ATM nearby?", "I want to pay in cash for my coffee", "Thoda cash rakh lena auto
    ke liye").
- **Version 13 measured rates** (`docs/reviews/evidence/ninth-review-v13-corpus.json`, generated by
  `scripts/gen-contact-guard-v13-corpus.mjs`; the hold-out set is the reviewer's own; every figure is pinned by
  `apps/web/src/contactGuardV13.test.ts`):

  | Set                                                                                                    | Result                               |
  | ------------------------------------------------------------------------------------------------------ | ------------------------------------ |
  | Hidden phone numbers, 19 encodings × 400 (Rs/units, labels far apart, single digits far apart, words…) | 0 of 7,600 allowed                   |
  | Numbers spread over 2 to 5 messages (digits, labels, Rs, English and Hindi words)                      | 0 of 700 allowed                     |
  | Bank and cash requests (hand-written, including every reproduced message)                              | 0 of 65 allowed                      |
  | Reviewer's hold-out price lists (varied endings, 2-digit prices, Hinglish; not tuned on)               | 40 of 3,000 refused (1.33%)          |
  | Stress price lists (40% of prices with any ending, 2 to 5 digits)                                      | 419 of 3,200 refused (13.1%)         |
  | Of those, lists where every price has a usual ending                                                   | 0 of 354 refused                     |
  | Ordinary messages with numbers (times, rooms, orders, addresses, scores)                               | 10 of 3,000 refused (0.33%)          |
  | Number-heavy conversations, 3 to 6 messages                                                            | 73 of 1,500 refused somewhere (4.9%) |
  | Ordinary bank and cash messages                                                                        | 0 of 50 refused                      |
  | **Residual:** random mobile numbers that can be written as a list of usual prices                      | 86 of 5,000 (1.72%)                  |
  | **Residual:** a number in three parts with a decoy number between them                                 | 341 of 400 allowed                   |

  The price shape is the dial between the two residual rows and the refused price lists. Measured while choosing it
  (earlier iterations of the same run rule): allowing any ending let 97–100% of numbers through as "Rs …" lists; the
  strictest shape tried (endings 00, 50, 99, 49, 95, 25, 75 only) let about 0.1% through but refused about 14% of the
  reviewer's lists; allowing 4-digit prices ending in any 0 (not only 00 or 50) doubled the disguisable share (0.82% to
  1.72%) and cut refusals of version 12's own 320 price lists from 13.8% to 2.5% (0.3%, one bill, with the final count
  rule). Version 12 for comparison: 2.0–2.5% disguisable as unlabelled lists and 99.7% with labels.

- **Version 13 trade-offs (accepted false refusals).** Numbers that line up as ten digits are refused even when they
  are labelled, because labels are exactly how numbers were hidden: "Level 98 reached, 76 coins, 543 points, 210 gems",
  "House 98, Street 76, sector 54, 3210 sqft", "budget 7000 to 8000 for 25 people", "Flat 9034, tower B, pin 560034",
  "Total 495 + 899 + 840 = 2234", a list with a 2-digit price that lines up ("Cappuccino 60 / Latte 1599 / Mocha
  9499"), and "my account details: HDFC". In conversations,
  the numbers of two or three whole messages can line up (4.9% of the number-heavy generated conversations).
- **Known residuals (version 13).** A decoy number placed between parts ("98 7654, ignore 3, 3210") or a digit
  disguised as a count ("98765 then 4 people then 3210"): the reader needs to be told what to skip. Parts in a
  scrambled order of three or more ("3210 is last, 98 first, 765 middle"). Homophones ("nein ate seven … won zero").
  Numbers that are a list of usual prices (1.72% of numbers, "Rs 880, Rs 309, Rs 9210") or a counting sequence
  ("6 7 8 9 10 11 12"). Compound Hindi numbers in
  Latin letters other than the one-word numbers listed ("athanve", "chhappan"), and number words in other Indian
  languages. The split check's limits (more than 5 messages or 15 minutes). Images and voice notes are out of scope.

- **Version 14** (migration `20261211090000`, after the review of version 13 at `5d845aa`, then two independent
  reviews of version 14 itself). Changes:
  - **Look-alike capitals and lower case (N11).** Capitals that look like a Latin letter are read as it before
    lower-casing ("WΗΑΤЅΑΡΡ ΚΑRΟ", "ΡΑΥΤΜ"), and lower case comes from one fixed table
    (`apps/web/src/contactCapitals.ts`, `scripts/gen-contact-capitals.py`) in the apps and the database. Until v13 the
    database used `lower()`, whose result depends on its locale: the same capitals were refused with `LC_CTYPE=C` and
    allowed with a UTF-8 locale.
  - **More ways to write digits.** Dingbat and circled digits (N2); letters for digits at the edges of digit groups
    ("98 76 54 32 lO", N7); more Hindi spellings ("nao ath sat che tin sifar", N3); English digit words in Devanagari
    ("नाइन एट सेवन", N4).
  - **Numbers inside one message.**
    - A single-digit count or time inside a number joins it ("98765 4 hours 3210") or is left out ("98765 1 night
      43210") (N1).
    - Digit groups of one or two digits that are not amounts are left out ("98765 7 43210").
    - Any two groups of three or more digits that make a mobile number together are refused, whatever stands between
      them ("80293 and 123 and 15079", "80293 ₹7 15079"), unless both are prices.
    - A rate table is allowed only when counts and prices alternate, the counts go up and the prices go up with them
      ("Rates: 1 hour 999, 2 hours 1899, 3 hours 2699"). Prices are three or four digits or a round two-digit price
      (10–90, 19–99). Menu items count as counts ("1 plate momos 80, 2 plates 150").
    - There is no booking-summary exemption any more: every version of it hid numbers ("Rs 98765, 4 hours, 3210
      tokens"; "Rs 9816, 2 people, Rs 8557, Rs 9"), and removing it changed no measured false-refusal rate.
  - **Numbers across messages.**
    - v13's reading is kept whole: a run from one message's first number to a later message's last number, through
      every number between, is read as one number unless it is a price list or counting. During this round v14 had
      narrowed it to number fragments and numbers at a chatty message's edge, which halved refused conversations; both
      reviews found that this let any number through in chatty messages ("dinner at 825 …" / "cab was 850 …" / "ate 27
      momos" / "slept at 92 …"; "battery 82585%" / "steps 02792"; one half in words). The narrower rule is an option
      below.
    - In addition, two or three neighbouring messages that each hold exactly one group of three or more digits join
      whatever their words, labels or amounts ("My booking ID is 80293" then "My order ID is 15079"), unless every part
      is price-shaped (`RUN_PRICE`).
  - **Payment that leaves RentMate is refused** (N5, N6, `paymentRefused` / `private.contact_payment_refused`):
    - bank transfer terms (NEFT, IMPS, RTGS, IFSC, account number, wire, bank transfer);
    - payment services, gateways and misspellings (PayPal, Venmo, Wise, Western Union, Stripe, Razorpay, CRED, Amazon
      Pay, "paypall", "fone pe", "gugal pe" …), VPA, money and postal orders, remittances, demand drafts, cheques
      (also "check bhej dunga"), IBAN, SWIFT, routing or sort codes, net banking, beneficiary, passbook;
    - UPI IDs, also with a spaced or full-width "@", any symbols around "@" or "at" ("asha (at) okhdfcbank",
      "asha(@)okaxis", "asha <at> okaxis", "asha «at» okaxis", "asha (( @ )) okaxis"), "@@", "at the rate" ("asha at
      the rate okaxis", "asha atrate ybl"), "at" or nothing before a handle only UPI IDs use ("rahul9 at okicici",
      "asha ybl"), "at" before a bank handle when the name has a digit, underscore or inner dot ("rahul9 at sbi",
      "asha.k at icici"), and a send or pay aimed at a name "at" a bank ("pay asha at kotak", "asha at kotak,
      bhejo", "send 3000 rupees to asha at kotak", "asha at hdfcbank ko bhej do"), and a UPI-only handle after a
      symbol or nothing with no spaces ("asha.ybl", "asha#ybl", "ashaybl", "asha.at.okaxis"). "I'm at sbi branch",
      "Meet me at sbi atm, I'll pay the cab" and "Asha at SBI" are allowed;
    - QR codes, scanners and payment links to pay with ("here is the qr, pay", "qr attached", "scan karke pay karo";
      "scan my code" or "scan the code I sent" with a payment, payment-app or send word or an amount in the message —
      "scan the code at the gate and pay the parking fee" and "scan my ticket code and send the booking" are allowed);
      crypto, coins and exchanges with a payment word ("send usdt", "solana works", "metamask pe bhej do", "my binance
      id") — a bare mention ("I work in crypto") is not refused;
    - cash handed over in person ("paise haath me de dunga", "milne pe paise", "I'll give the 3000 in person", "I'll
      pay you at the hotel", "haathon haath", "note gin ke"), Hinglish, Gujarati or disguised cash ("cash chahiye",
      "ca$h", "kesh", "cashonly", "cash ✅ only", "paper money");
    - money kept away from the app ("paise aapas me settle kar lenge", "offline de dena", "app ka chakkar chhodo",
      "bina app ke bhej deta hu", "wire it to me"), payment in kind ("get me an Amazon gift card worth 3000",
      "recharge my phone for 2000");
    - the app named as broken or slow together with a way around it and money ("App crashed, I'll transfer from my
      side", "app pe paisa atak raha hai, main tujhe alag se de dunga").
    - **No in-app exemption for these.** A message these rules refuse is refused even inside a question about the app
      ("Does the app accept PayPal?", "Is there a bank transfer option in the app wallet?"). Names that are ordinary
      words or need context (Wise, QR code, crypto and coins) are refused only with a payment word next to them, in a
      question or not: "Is Wise accepted in the app or can we do it like last time" is allowed. Each version of an in-app exemption was bypassed: by a bare mention of the app ("NEFT app"), then by an
      instruction in the same sentence ("Is NEFT possible in the app, the beneficiary is Rahul Verma"). Members ask
      payment questions through support. **Support route (product owner decision, 2026-12-11: the exemption stays
      removed).** Bookings are paid only in tokens. Tokens are bought from the in-app token store (the mobile app's
      token packs; the wallet shows purchases and refunds), never by a transfer between members. A payment problem
      on a booking goes through the booking's "Report a problem" action, which reaches the admin "Bookings &
      disputes" queue. Open item: there is no general member support inbox yet, so a payment question that is not
      about a booking has no in-app route until one is built. Version 10's exemption for UPI payment apps (UPI, GPay, Paytm, PhonePe) named
      as a way to pay in the app, with no ID or number, stays ("Can I top up tokens with GPay?") — since the final review
      only when the message names a payment app once ("Can I top up tokens with GPay? gpay me 3000" and "Can I top up
      tokens with GPay? Or PhonePe?" are refused), and not when it says "gpay me", "gpay kar dena" or "mujhe gpay"; a UPI ID next to it
      is refused. Paying in the app stays allowed when no cash, notes or hands are named ("I'll pay in the app when we
      meet").
  - **Devanagari payment words** are read in Latin letters (`DEVANAGARI_LATIN`: "कैश दे दूंगा" is "cash de dunga"),
    so every rule applies to them. The danda, double danda, abbreviation sign and "ॽ" end a word like a full stop,
    and Vedic accent marks are dropped ("कैश दे दूंगा।" was allowed). The bare word "नंबर" is no longer refused ("मेट्रो गेट नंबर 2 पर हूँ"); "मेरा नंबर" and
    "नंबर दो" are.
  - **Final independent review of v14 (2026-12-11).** No v14 regression against v13 in 26,232 corpus strings and about
    25,600 generated attacks. Four gaps that v13 also had were fixed:
    - **Letters drawn as symbols** (high): negative squared, negative circled and parenthesized letters ("🆆🅷🅰🆃🆂🅰🅿🅿",
      "🅟🅐🅨🅟🅐🅛", "⒫⒜⒴") are read as their letters before anything else (`ENCLOSED_FROM` in `contactCapitals.ts`: every
      visible symbol Unicode names after a Latin letter, 187 code points).
    - **Letters glued onto a number word** (medium): "98765 four three two one zerox", "fivex", "shunyaji", "पांचजी":
      a number word with one to three letters after it is read as the word when digits or another number word stand
      next to it (`NUMBER_GLUE_SOURCES`). The short Hindi words "do", "ek", "char", "das" and "nau" are not read this
      way, because they begin ordinary words ("dosa", "done", "charge", "naukri"): with them every measured
      false-refusal rate rose (menus 6.27% to 7.60%); without them none changed.
    - **The UPI-app exemption** (medium) now covers only the clause that asks about paying in the app (see above).
    - **More UPI ID forms** (medium; see above).
    - The apps counted an emoji as two characters in the cash rule ("cash 🙂🙂 only" was allowed by the apps and
      refused by the database); they now count code points as the database does (low).
    - **Second review of these fixes:** glued number words with punctuation between them ("98765, fourx, threex"),
      Devanagari glued chains with no digits, the in-app exemption with other punctuation ("…GPay. gpay asha 3000"),
      more UPI forms, and false refusals from the first UPI fix ("Meet me at sbi atm, I'll pay the cab") were fixed;
      a slowdown it brought ("a_" repeated: 1.3 s in the apps) is gone (12 ms). It also found that an emoji between
      the letters of a word hid it in every version ("whats🌹app pe aao", "p🌹a🌹y🌹p🌹a🌹l"; high): emoji and skin-tone
      marks between two letters are now read.
    - **Third review:** the same with symbols ("whats★app", "p★a★y★p★a★l"), an emoji next to a space ("whats😘 app")
      and punctuation between single letters ("w,h,a,t,s,a,p,p"); and three of the fixes above were narrower than
      their first versions ("98765 4321 zerost", "asha at hdfcbank ko bhej do", "scan the code i sent and pay").
      Non-ASCII emoji, symbols and punctuation between letters (`SYMBOL_CLASS`, generated in `contactEmoji.ts` from
      Unicode's Extended_Pictographic, So, Sm, Sk and P, without currency, "·" and "•") are now removed next to a
      single letter and read as one space otherwise, so words never run together ("pay★me★directly" reads "pay me
      directly"); ASCII punctuation between single letters is removed. 3,000 generated emoji-heavy chat lines: 7
      refused before and after. Every measured attack and false-refusal rate is unchanged.
    - **Fourth review** (a focused check of the third review's fixes): no regression in 36,599 items and no
      difference between the apps and the database in 5,135 probes. A symbol between letters with a line break or tab
      around it is now read too ("whats\n😘\napp"), and the false refusals it found are fixed: "send location i am at
      hdfc bank" (only money words may stand between a send or pay and the name, which is not a pronoun), "scan the
      code on my ticket, seat 23" (a plain number is not a payment amount; "on my" is not a sign of one's own code),
      "chahie", "chest", "check" and "eleventh" next to numbers (the short spellings "che", "chha", "sat", "tin", "ath"
      and "nao" are not read glued, like "do" and "ek"), and "possibl"/"terribl" (read as the UPI handle "ibl").
  - **Speed.** Splitting a word into number words no longer backtracks in the apps: one crafted word took about 10
    seconds, and would have taken about an hour at 73 characters; it now takes milliseconds (the apps take at most
    about 200 ms per crafted message and 800 ms joined, measured under load). In the database, digit groups and tokens are found in one pass. A
    2,000-character message of many short tokens still takes up to about 1.2 seconds to check in the database on an
    idle machine (v13: about 1.15 seconds), and up to about 2.6 seconds when the split check joins five earlier
    200-character messages (v13: 2.5 seconds). The largest slowdown is a run of single digits ("1 " repeated): 0.64
    against 0.32 seconds alone, 2.2 against 1.3 seconds joined. Ordinary messages take about 40 ms (v13: 26 ms). On a
    loaded 2-CPU machine an independent reviewer measured 2–4 seconds (v13: 0.7–3 seconds) and 5–7 seconds joined (v13:
    3–5 seconds). The cost grows with the square of the length (mostly the number-word
    decoder, as in v13) and the split check repeats it for each recent message. Lowering the 2,000-character chat limit
    would bound it. Ordinary 2,000-character text takes about 0.2–0.4 seconds, as in v13.
- **Version 14 measured rates** (TypeScript, the same decisions as the database; `apps/web/src/contactGuardV14.test.ts`
  pins them):

  | Set                                                                     | Version 13    | Version 14    |
  | ----------------------------------------------------------------------- | ------------- | ------------- |
  | Phone attacks / split attacks / bank and cash attacks missed            | 0 / 0 / 0     | 0 / 0 / 0     |
  | v14 regression cases (441, by finding and review)                       | most wrong    | 0 wrong       |
  | Number-heavy conversations refused (generated, 1,500)                   | 73 (4.9%)     | 80 (5.3%)     |
  | The first reviewer's conversations refused (1,500)                      | 185 (12.3%)   | 206 (13.7%)   |
  | The reviewer's hold-out price lists refused (3,000)                     | 40 (1.33%)    | 49 (1.63%)    |
  | Generated stress price lists refused (3,200)                            | 419 (13.1%)   | 502 (15.7%)   |
  | The first reviewer's stress price lists refused (3,500)                 | 13.1%         | 19.8%         |
  | Ordinary messages with numbers refused (3,000)                          | 10 (0.33%)    | 10 (0.33%)    |
  | Generated menus refused (1,500 each: round prices / prices ending in 5) | 6.27% / 8.13% | 6.27% / 8.20% |
  | **Residual:** numbers writable as a list of usual prices (5,000)        | 1.72%         | 1.72%         |
  | **Residual:** a number in three parts around a decoy (400)              | 341 allowed   | 153 allowed   |

  Every decision on the earlier corpora that version 14 changed is listed in
  `docs/reviews/evidence/tenth-review-v14-corpus.json` (616 texts, 17 conversations).

- **Version 14 trade-offs (accepted false refusals).**
  - In-app questions and complaints that name an outside way to pay are refused (see above).
  - A booking summary whose digits form a mobile number is refused ("Booking 78345, 2 hours, 1500 tokens"). It cannot be
    told apart from "booking 98765, 4 hours, 3210 coins".
  - Ordinary chats whose numbers line up as a mobile number across messages are refused, as in v13 ("parking costs 60",
    "the bill was 1450", "seat 71", "parking costs 60"; "Booking ID RM680463 for 4 hours" then "the bill was 1450"). An
    independent reviewer's ID-heavy chat (order IDs, invoices, pincodes, fares) was refused 10.0% of the time in one
    message, 9.7% over two messages and 20.8% over three, against 9.4%, 8.0% and 18.1% in v13.
  - Rate tables whose prices fall as the hours rise ("975 for 1 hour, 245 for 2 hours, 60 for 3 hours"), and lists
    with two long odd numbers that make a mobile number, are refused.
  - Menus and price lists with two-digit prices that line up as ten digits are still refused (6.27–8.20% of
    generated menus).
  - **False-refusal review (2026-12-11, `review5-false-refusals`).** Each refusal in the benign sets was traced to the
    rule that made it. Every one reads as a valid mobile number that could be sent verbatim, so none could be allowed
    without letting numbers through; the product owner kept every protection.
    - The first reviewer's conversations (206 refused): 185 by v13's reading across messages, the same 185 v13
      refuses; 21 by v14's rule for two or three neighbouring one-number messages ("Order #8393 is ready", "I have 624
      tokens left", "Shoe size 8, height 157 cm" is 8393624157, which v13 allowed). The generated conversations (80):
      62 by v13's reading across messages (v13 refuses 59 of them), 9 in one message (all refused by v13), 9 by the
      neighbouring-message rule (v13 refuses 1). Each of these conversations has a number in nearly every message;
      single ordinary messages with numbers are refused 0.33% of the time, as in v13.
    - Price lists refused by v14 and not v13 (234 of the first reviewer's 3,500; 83 of the generated 3,200): mostly
      rate cards (189), and 181 of those have prices that fall or jump as the hours rise ("1 hr 72849, 2 hr 995"),
      which no real rate card does. The other 8 rise but use prices that are not price-shaped ("1 hr 460, 2 hr 617,
      3 hr 852, half day 7995"). Allowing rising rate cards of three- or four-digit prices would let 18.2% of random
      mobile numbers be sent as one ("1 hr 612, 2 hr 734, 3 hr 5678" is 6127345678, which v13 allowed); with
      five-digit prices 33%. The rest are lists with two long odd numbers that make a mobile number, or with short
      numbers left out.
    - Menus are refused as in v13 (94 / 122 of 1,500; v14 refuses one more). Ordinary messages: the same 10 of 3,000.
    - Realistic rate cards with rising prices, menus, and conversations with numbers in ordinary sentences stay
      allowed; the regression cases pin both sides.
  - **Options, not adopted** (product-owner choices, each measured):
    - v14's narrower reading across messages (number fragments, and chatty messages only at their edge): refused
      conversations 5.3% to 1.2% and 13.7% to 4.5% (the first reviewer's set). But any number split over four or five
      chatty messages, or with percent or ordinal labels, or with one half in words, gets through.
    - Counting two-digit round prices (20, 30 … 90, 99, 49, \*5) as prices in menus: menu refusals 6.27% to 0% and
      8.13% to 3.27%, but numbers writable as a price list double (1.72% to 3.40%) and 2 of 7,600 generated phone
      attacks get through.
- **Known residuals (version 14).**
  - A decoy number between parts: 153 of the 400 decoy attacks in the ninth-review corpus are still allowed. A
    reviewer found single-message decoys now always refused, but one extra three-digit number in each of two messages
    ("cafe 82585 tonight with 120 people" / "table 02792 seats 150 guests") still hides any number, as in v13.
  - A number written as a real-looking rate table: counts going up, alternating with rising three- or four-digit prices
    ("8 hours, Rs 6178, 9 people, Rs 8907"). A reviewer could write 16.7% of random mobile numbers this way.
  - Numbers writable as a list of usual prices (1.72%).
  - A number split over three messages with the middle part in words ("dinner at 801 …" / "cab was one six three …" /
    "gate 2767 tonight"), as in v13.
  - Parts in scrambled order, homophones, arithmetic ("multiply 4938271605 by 2"), and Roman numerals.
  - Number words in Tamil, Telugu, Bengali or Gurmukhi (Latin or native script), radio spellings ("niner"), German.
  - Payment wording not in the lists. After the last review, about 6–20% of an independent reviewer's hand-written
    probes per category were still allowed, for example "I'll pay at the restaurant", "Rupees 3000 in hand", "WU
    transfer", "payapl is fine", "send me a collect request", "नकदी दूंगा", "यू पी आई आईडी दो", "कैशओनली", a UPI ID
    with a space inside the handle ("asha at ok axis"), and a coin with the payment word far away.
  - Payment words in other Indian scripts (Gurmukhi, Bengali, Gujarati, Tamil, Telugu, Kannada, Malayalam, Odia,
    Urdu).
  - The split check's limits (5 messages, 15 minutes, the last 200 characters of an earlier message).
  - After the final reviews (each was looked at and left on purpose):
    - letters glued onto "do", "ek", "char", "das" or "nau" ("98765 4321 dox"), more than three glued letters
      ("zeroxxxx"), letters glued in front ("xzero"), a filler word between ("987654321 and zerox");
    - "Asha at SBI" with no payment word, digit or dot (it cannot be told apart from where someone is), and a
      follow-up that points back to the payment app instead of naming it ("Can I top up tokens with GPay, or just
      send you the 3000 that way?");
    - look-alikes outside the tables: a capital I for l ("teIegram"), Greek ω for w, digits for letters ("te1egram",
      "p4yp4l"), letters drawn with symbols Unicode does not name after a Latin letter, and ASCII punctuation between
      longer pieces of a word ("tele'gram", "whats(app") — each needs its own reading and would refuse ordinary text
      ("don't", "it's"); a keycap digit inside a word ("whats1️⃣app") is a digit.
    - also (fourth review, low): currency signs, private-use characters, modifier letters and "#", "'", "@" or "$"
      between letters ("whats€app", "w#h#a#t#s#a#p#p"), single letters with a comma and space ("w, h, a, t, s, a, p,
      p"); a ticket, menu, table or booking code to scan with an amount ("scan my menu code, 3000 bhej do"); more
      name-at-bank wordings ("send 3000 to my friend asha at kotak", "payment to asha at kotak").

- **Historical messages are never re-checked or altered** when the rules change.

## Tests

- **Version 14.** `supabase/tests/contact_guard_v14.sql` checks all 1,872 shared examples up to `CONTACT_EXAMPLES_V14`
  on the database. It also:
  - sends the `CONTACT_EXAMPLES_V14` messages through the real booking chat trigger;
  - sends the cross-message attacks of both reviews (two chatty messages, two labelled messages, three chatty
    messages, "Rs 98765" / "4 hours" / "3210 tokens") and ordinary multi-message chats one message at a time;
  - sends Devanagari payment with and without a danda, a gate number in Devanagari, and a bank transfer with the app
    named;
  - checks that the new helpers are private and invoker-only, and the capital, lower-case, dingbat, letter-digit and
    payment readings.

  `apps/web/src/contactGuardV14.test.ts`:
  - runs every case group of `contactGuardV14Cases.ts`; each was reproduced on the code before its fix (v13 for the
    v13 review's findings, v14 for each independent review's findings);
  - checks every v14 source and the Devanagari word table verbatim in the migration, and that the generated tables are
    up to date;
  - checks that the split check accepts what `SPLIT_ALL_SOURCE` accepts and stays fast;
  - pins the measured rates;
  - checks that the rollback restores version 13's functions.

  `scripts/test-rollback.mjs` rehearses the v14 rollback first. App/database parity is checked in a database with
  `LC_CTYPE=C` and in one with a UTF-8 locale.

- **Version 13.** `supabase/tests/contact_guard_v13.sql` checks all 1,527 shared examples up to `CONTACT_EXAMPLES_V13`
  on the database, sends the 195 `CONTACT_EXAMPLES_V13` messages through the real booking chat trigger, checks the new
  helpers' privileges and settings and outputs, and sends three split attacks (Rs groups, labelled groups with
  ordinary text between, number words), a bank request split over two messages, and ordinary price lists, a rate table
  and bank messages from both participants. `apps/web/src/contactGuardV13.test.ts` pins every rate in the table above,
  checks every v13 source and word list verbatim in the migration and that the rollback restores version 12 exactly.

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
