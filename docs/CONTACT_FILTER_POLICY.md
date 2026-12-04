# Contact-detail filter policy

RentMate keeps conversations and payments inside the app, so members stay protected (in-app calls, token holds,
reports and SOS). The filter refuses contact details and attempts to move off the platform, on the **server**
(`private.contact_info`, `private.reject_split_contact`) for the booking chat and the dating chat on both apps. The
apps run the same rules first (`apps/web/src/contactGuard.ts`) only to explain a refusal before sending.

## What is always refused

| Kind                    | Examples                                                                                                                                                                                                                                                    |
| ----------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Phone numbers           | `98765 43210`, `9 8 7 6 5 - 4 3 2 1 0`, `98765 432l0`, spelled-out digits, invisible characters between digits                                                                                                                                              |
| Emails and UPI IDs      | `asha@gmail.com`, `asha at gmail dot com`, `asha@okaxis`                                                                                                                                                                                                    |
| Handles and links       | `@asha_r`, `asha.in`, `wa.me/...`                                                                                                                                                                                                                           |
| Outside apps            | WhatsApp, Telegram, Instagram, Snapchat and payment apps, with common misspellings (`telegrm`, `snapchet`) and shorthands with a handle (`tg asha_r`, `ig: asha.reads`)                                                                                     |
| Moving off the platform | "let's talk outside the app", "pay me directly", "direct payment please", "move to personal chat"                                                                                                                                                           |
| Split messages          | The sender's own last 5 text messages from the last 15 minutes in the same conversation are read together with the new one: "98765" then "43210" is refused. A per-sender, per-conversation lock means two halves sent at the same moment cannot both pass. |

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
- **Historical messages are never re-checked or altered** when the rules change.

## Tests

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
