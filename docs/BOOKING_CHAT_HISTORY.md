# Booking chat history policy

The website and the Android app show the **same booking conversation, in the same order, with the newest messages
visible**, and recover from realtime gaps. Both use one contract:

- `public.booking_messages_page` (migration `20261203160000`): older-than pages, newest first;
- `public.booking_messages_after` (migration `20261203190000`): newer-than pages, oldest first, for catch-up;
- the shared client module `apps/web/src/market/bookingChatHistory.ts` (`createChatSync`), re-exported to Android from
  `apps/mobile/src/lib/shared.ts`.

Both migrations must be applied **before** either app version that uses them is deployed
(`docs/DEPLOYMENT_MIGRATION_ORDER.md`).

## The policy

| Rule               | Value                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who can read       | The booking's two participants only. Both functions are `security invoker`, so the same row-level security as a direct select applies. Anonymous callers cannot execute them.                                                                                                                                                                                                                                                                                                      |
| First view         | The newest **50** messages (`CHAT_PAGE_SIZE`).                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Older history      | Loaded **50 at a time** when the member scrolls up, until the start of the chat. Nothing is hidden or dropped: every message can be reached on both apps.                                                                                                                                                                                                                                                                                                                          |
| Order              | `(created_at, id)`: a total order. Messages written in the same transaction (a booking and its automatic notice) share a timestamp and are ordered by `id`, so pages never skip or repeat them.                                                                                                                                                                                                                                                                                    |
| Cursors            | Older pages: the `(created_at, id)` of the oldest message held. Catch-up: a `(created_at, id)` to fetch strictly after. Both parts are required; a half cursor is refused (`22023`).                                                                                                                                                                                                                                                                                               |
| Page size          | 1 to 100 rows, enforced by the server. The apps ask for 51 to learn whether more exist.                                                                                                                                                                                                                                                                                                                                                                                            |
| Subscription first | Each app joins the realtime channel **before** reading history. The controller reads nothing until the channel reports `SUBSCRIBED`, so nothing committed between the two is missed. If realtime has not joined after 4 seconds, the chat loads anyway and catches up once realtime arrives.                                                                                                                                                                                       |
| Catch-up           | On every rejoin (`SUBSCRIBED` after `CHANNEL_ERROR`, `TIMED_OUT` or `CLOSED`) and every resume (Android returning to the foreground, a browser tab becoming visible, the browser coming back online, or "Try again"), the controller fetches newer messages with `booking_messages_after`, 50 at a time.                                                                                                                                                                           |
| Watermark          | Catch-up starts from the newest message obtained from a **server read**, never from a realtime or send result, so a live message arriving right after a gap cannot hide the messages missed before it. It starts 2 minutes earlier (`CATCH_UP_OVERLAP_MS`) to include a message whose transaction committed late; duplicates from the overlap are merged by id.                                                                                                                    |
| Far behind         | More than 20 catch-up pages (about 1,000 messages): the newest page is reloaded instead, and older history is paged in again on demand. The list never has a hole: older pages still loading at that moment are discarded. A server without `booking_messages_after` gets the same reload, so the apps keep working during a staged rollout.                                                                                                                                       |
| Contiguity         | The list is always one gap-free run of the conversation. Its floor is the oldest message read from the server. The first load and every reload keep only messages at or after the page's oldest message; sends or live messages that are older are dropped and paged in again. A send or live message older than the floor is not shown until its page loads. Older pages are always read from the floor, never from a stray held message. (Second independent review, finding 1.) |
| Concurrency        | Loads and catch-ups run one at a time; any number of triggers during a run are coalesced into one more run. Sends, live inserts, older pages and catch-up pages can complete in any order and give the same result.                                                                                                                                                                                                                                                                |
| Duplicates         | Pages, live inserts and the app's own send response are merged by `id` (`mergeMessages`). The merge is idempotent and order-independent.                                                                                                                                                                                                                                                                                                                                           |
| Timestamps         | Compared with microseconds (`timeKey`), in both the PostgREST and realtime formats, matching the database order.                                                                                                                                                                                                                                                                                                                                                                   |
| Connection state   | Both apps show "Reconnecting…" while the channel is down, and "Try again" after a load error.                                                                                                                                                                                                                                                                                                                                                                                      |
| Retention          | No change. This policy only reads; nothing is stored, edited or deleted.                                                                                                                                                                                                                                                                                                                                                                                                           |

## Where it is tested

- `apps/web/src/market/bookingChatContiguity.test.ts`:
  - the exact reproductions from the second independent review (page size 50, 60 messages);
  - stray older live messages, and older pages read from the floor;
  - **2,000 seeded randomised interleavings**: sends, lost and duplicated live delivery, drops, rejoins, resumes,
    older pages, and replies in random order, with page sizes 1–5 and catch-up limits 1–4. Each case must end with a
    gap-free run ending at the newest message, and scrolling to the top must reach the whole conversation in order.
    Zero failures are required.

- `apps/web/src/market/bookingChatSync.test.ts` (deterministic: server replies are held and released in a chosen
  order):
  - subscription before history, the startup race, and no realtime;
  - events missed while the channel was down, a live message right after a gap, and foreground or visibility resume;
  - a late-committing message, a long gap and the far-behind reload, and a server without the catch-up function;
  - load errors and recovery, coalesced bursts, and sending, paging and reconnecting at once;
  - a stale older page after a reload, duplicate delivery, and dispose.
- `apps/web/src/market/bookingChatHistory.test.ts`: page boundaries (0, 1, 50, 51 and 100 messages), a
  1,037-message conversation with ties, ordering, and that both apps use the controller subscription-first with their
  resume triggers.
- `apps/mobile/src/test/bookingChatShared.test.ts`: the same controller through Android's import path.
- `supabase/tests/booking_chat_history.sql`: older-than pages over 237 messages with shared timestamps, bounds,
  refusals, no mixing of bookings, stranger isolation, security invoker.
- `supabase/tests/booking_chat_catchup.sql`: catch-up over the same history in order with none skipped or repeated,
  strictly-after semantics and tie order, agreement between the two functions, bounds, full-cursor refusals,
  stranger isolation, security invoker, and a new message caught up by the other participant.
