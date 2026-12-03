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

| Rule                                                     | Refused                                                                                                                                        | Allowed                                                                                                                                  | Why                                                                                                                                                                                                                                                                                                                                                                                                       |
| -------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Direct payment or booking, "pay me directly" (version 6) | "direct booking is better", "pay me direct, it's cheaper", "pay me directly lol, through the app is a scam", "direct deal, in app costs extra" | "Is direct payment through the app safe?", "Can I pay you directly in the app?", "Will you accept direct payment of the tip in the app?" | Allowed only when in-app wording is attached to the phrase: same clause, at most three ordinary words between, no "but/or/lol/not/instead" between, and no negative remark about the app after it ("is a scam", "is expensive", "costs", "fees", "takes a cut", "lol", "jk"). Each phrase must be exempt on its own. A negation anywhere ("not through the app", "skip the app") cancels every exemption. |
| "add/follow/reach me on ..."                             | "follow me on my page", "add me on gram"                                                                                                       | "follow me on the map", "add me on the booking", "reach me on the in-app call"                                                           | Allowed when the next words name something inside the app (map, booking, app, chat, call, route, location, calendar).                                                                                                                                                                                                                                                                                     |
| "tele"                                                   | "message me on tele", "chat on tele?"                                                                                                          | "Saw it on tele last night", "The tele serial starts at 9"                                                                               | In Indian English "tele" means television; it counts as Telegram only after a contact verb (chat, message, text, ping, add, find, reach, contact).                                                                                                                                                                                                                                                        |
| "snap me ..."                                            | "snap me tonight", "snap me your id"                                                                                                           | "snap me a photo of the menu", "snap me the menu please"                                                                                 | Allowed when it asks for a photo, picture, selfie, menu or view.                                                                                                                                                                                                                                                                                                                                          |
| "personal chat/id"                                       | "let's move to personal chat", "what's your personal number"                                                                                   | "This is a personal chat", "Please keep personal chats kind"                                                                             | Refused with possession ("my/your personal ...") or a move ("to/on personal chat"), not as a description.                                                                                                                                                                                                                                                                                                 |
| "outside/without the app"                                | "meet outside the app", "continue without rentmate"                                                                                            | "We met outside the app store", "We can continue without the app glitches now"                                                           | Not triggered when the app word is part of another noun (app store, app glitches, app update, app issues).                                                                                                                                                                                                                                                                                                |

An in-app mention never excuses other contact details: "direct payment through the app or gpay me" is still
refused for the payment app, and a phone number is refused wherever it appears.

## Ambiguous messages and trade-offs

- **Version 6 accepted exceptions in the review corpus.** "Is direct booking available for Sunday?" is refused: no
  in-app context, and the off-platform reading is possible. "75,000 or 90,000 for the full day?" is read as a phone
  number: ten digits starting with 7 once the separators are joined. This predates version 4. Both are tracked as low
  findings.
- **Residual: an attached exemption followed by a vague rejection.** For example "direct payment through the app? nah,
  cash". Cash is not a contact detail, and ordinary messages mention cash ("I want to pay in cash for my coffee"), so
  this is left to reports and moderation.

Some messages cannot be classified safely from text alone. The chosen policy:

- **Refuse when the only reading that makes sense is off-platform.** "direct booking is better" is refused, though a
  member may simply mean booking without a long chat. The member is told why and can rephrase ("I'll book through
  the app"). A wrongly refused message costs a rephrase; a missed contact exchange can expose a member to an
  unprotected meeting or payment.
- **Allow when the in-app reading is explicit.** "Is direct payment through the app safe?" is allowed: the in-app
  context is stated and nothing in the message is a contact detail.
- **Evasion through vague wording stays possible**, for example "find me where the birds are blue". No text filter can
  close this without blocking ordinary speech. Reports, blocking and moderator review are the backstop.
- **The split check only reads the sender's own recent messages in that conversation.** It never reads the other
  person's messages, stores nothing, and never changes or deletes earlier messages. A split spread over more than 5
  messages or 15 minutes is not joined, by design, to keep the check bounded.
- **Historical messages are never re-checked or altered** when the rules change.

## Tests

- **Version 6.** `supabase/tests/contact_guard_v6.sql` and `apps/web/src/contactGuardV4.test.ts` check all 287 shared
  examples on the database and in the apps. These include the second review's probe corpus
  (`docs/reviews/evidence/second-review-contact-corpus.json`), its five bypasses and extra attempts at the attached
  rule. The corpus test requires zero allowed attacks, and no refused ordinary message except the two accepted ones.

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
