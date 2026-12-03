# Booking chat history policy

The website and the Android app show the **same booking conversation, in the same order, with the newest messages
visible**. Both use one contract: `public.booking_messages_page` (migration `20261203160000`) and the shared client
module `apps/web/src/market/bookingChatHistory.ts` (re-exported to Android from `apps/mobile/src/lib/shared.ts`).

## The policy

| Rule          | Value                                                                                                                                                                                                                                                               |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Who can read  | The booking's two participants only. The function is `security invoker`, so the same row-level security as a direct select applies. Anonymous callers cannot execute it.                                                                                            |
| First view    | The newest **50** messages (`CHAT_PAGE_SIZE`).                                                                                                                                                                                                                      |
| Older history | Loaded **50 at a time** when the member scrolls up, until the start of the chat. Nothing is hidden or dropped: every message can be reached on both apps.                                                                                                           |
| Order         | `(created_at, id)`: a total order. Messages written in the same transaction (a booking and its automatic notice) share a timestamp and are ordered by `id`, so pages never skip or repeat them.                                                                     |
| Cursor        | The `(created_at, id)` of the oldest message the app already has. Both parts are required; a half cursor is refused (`22023`).                                                                                                                                      |
| Page size     | 1 to 100 rows, enforced by the server. The apps ask for 51 to learn whether older messages exist.                                                                                                                                                                   |
| Live updates  | Each app subscribes to new rows **before** loading the first page, so nothing sent meanwhile is missed.                                                                                                                                                             |
| Duplicates    | Pages, live inserts and the app's own send response are merged by `id` (`mergeMessages`). The merge is idempotent and order-independent, so a message that arrives twice, or a send that completes while an older page is loading, appears once in the right place. |
| Timestamps    | Compared with microseconds (`timeKey`), in both the PostgREST and realtime formats, matching the database order.                                                                                                                                                    |
| Retention     | No change. This policy only reads; nothing is stored, edited or deleted.                                                                                                                                                                                            |

## Where it is tested

- `apps/web/src/market/bookingChatHistory.test.ts`: page boundaries (0, 1, 50, 51 and 100 messages), a 1,037-message
  conversation with ties, duplicate delivery, a send that races an older-page load, microsecond and id ordering, and
  that both apps use the contract with no fixed window.
- `supabase/tests/booking_chat_history.sql`: 237 messages with shared timestamps paged to the start with none skipped or
  repeated, page-size bounds, the half-cursor refusal, no mixing of bookings, stranger isolation, security invoker,
  and a new message appearing on the other participant's newest page.
