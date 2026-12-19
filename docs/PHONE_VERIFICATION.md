# Phone verification (web and Android)

**Status: the code is ready; switching it on is BLOCKED.** It needs an approved SMS provider and India's TRAI DLT registration (below). Until then, asking for a code is refused and the member's number is not changed. The website says "SMS verification isn't switched on for RentMate yet"; the Android app currently shows its generic "That didn't work" for these refusals (a wording follow-up).

## How it works

1. **Code sent.** In Profile → Verification, the member types a mobile number. The website (`apps/web/src/phoneVerification.ts`) and the Android app make the same call: `supabase.auth.updateUser({ phone })`. Supabase Auth creates a 6-digit code for a phone change.
2. **Delivery check.** Supabase Auth hands the code to RentMate's Send SMS hook, `POST /api/v1/hooks/send-sms` (`apps/api/src/sms/hook.ts`). The hook:
   - checks the Standard Webhooks signature (an HMAC-SHA256 over id, timestamp and body, with a 5-minute timestamp window);
   - sends only phone-change codes. Supabase Auth puts the destination in `sms.phone`; the hook sends there only when it exactly matches the pending new number (`user.new_phone`), differs from the confirmed number (`user.phone`), and `sms.sms_type`, if present, is `phone_change`. Phone sign-in, sign-up confirmation and reauthentication codes go to the confirmed number and are refused, as is any mismatched number or any other `sms_type`, before the limits are checked. Supabase does not label every code type (an MFA code has no `sms_type` either), so the protection rests on the destination: a code is sent only to the exact pending new number;
   - asks the database whether it may send (`public.sms_hook_admit`, migration `20261218120000`);
   - sends through the configured SMS provider.
3. **Code confirmed.** The member enters the code: `supabase.auth.verifyOtp({ phone, token, type: "phone_change" })`. Supabase Auth checks it, accepts it once and records `phone_confirmed_at`. That timestamp is what `private.is_verified(user, 'phone')` reads, and so what the likes, messages, calls, bookings and marketplace-chat gates read.

## Protections

| Protection                     | Where                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Code expiry                    | Supabase Auth ("SMS OTP expiry", set to 300 seconds; dashboard)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| One use only, no replay        | Supabase Auth: a confirmed code is consumed. The hook: one SMS per webhook id (a replay or retry sends nothing, and a refused delivery stays refused)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Wrong-code attempts            | Supabase Auth's verification rate limit, which is per IP address (dashboard), plus the 5-minute expiry. There is no attempt limit per code                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Indian mobile numbers only     | Hook and database: `+91` followed by 10 digits starting 6–9. No international or premium destinations                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Per account                    | At most 3 codes in 15 minutes and 8 in 24 hours                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Per number (any account)       | At most 5 codes in 24 hours                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Whole platform                 | At most 300 codes an hour (circuit breaker against SMS pumping)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Resend pacing in the app       | "Send a new code" waits 60 seconds (`RESEND_SECONDS`); the server limits apply regardless                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| Privacy                        | Numbers are stored only as hashes salted with the hook's database secret. After 30 days a log row's account id and number hash are cleared; only the delivery id, outcome and time stay (nothing is deleted). Those rows grow without limit (at most about 10,000 small rows a day at the platform cap); a reviewed retention job outside migrations should delete them later, because the migration policy forbids deletes in migrations. That is pseudonymous, not anonymous: with the secret, a number could be found by trying every Indian mobile number, and changing the secret resets the per-number counts. The code and the number are never logged |
| What counts towards the limits | Codes the gate allowed, including ones the provider then failed to deliver. Refused requests do not count, and nothing is counted while no provider is configured                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Verification state             | Server only (`auth.users.phone_confirmed_at`). The app shows what the database confirms                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |

## Log growth and performance

The SMS log keeps every row (migrations may not delete rows; see Protections). After 30 days a row's account id and
number hash are cleared. At the platform cap of 300 sends an hour, that is 7,200 rows a day, about 2.6 million a year, and
roughly 620 MB a year including indexes. Refused requests add rows too; they are bounded only by Supabase Auth's SMS
rate limit, so set that close to 300 an hour. Two partial indexes keep the work per request bounded as the log grows:
`sms_hook_log_uncleared` (rows that still hold an account id or hash) for the 30-day clearing step, and
`sms_hook_log_sent` (sends only) for the platform hourly count.

Benchmark (local PostgreSQL 16, 18 December 2026; scratch database, about 1.08 million rows: 792,000 already-cleared rows,
7,200 rows due for clearing, 216,000 sends in the 30-day window, and a burst of 60,000 refusals in the last hour; 88 MB
table):

| Measured                                              | Without the two indexes                  | With them                        |
| ----------------------------------------------------- | ---------------------------------------- | -------------------------------- |
| `sms_hook_admit`, 200 calls, steady state             | average 71.8 ms, maximum 91.7 ms         | average 0.38 ms, maximum 1.5 ms  |
| Clearing step, scan                                   | full table scan, 1,068,000 rows filtered | index scan of the 7,200 due rows |
| Clearing step, total (clears the 7,200 due rows once) | 115.8 ms                                 | 56.2 ms (the update work itself) |
| Platform hourly count with 60,000 refusals            | 7.4 ms, 60,000 rows filtered             | 0.06 ms (index-only)             |
| Per-account and per-number counts                     | 0.1 ms                                   | 0.1 ms                           |
| Index size                                            | 160 MB                                   | 185 MB                           |

Without the indexes the cost per request grew with the whole table while holding the platform-wide lock; with them it
depends only on recent rows. Deleting old rows still needs an approved retention period and a reviewed job outside
migrations (not part of this change).

## Settings

API settings (server only, kept in Render's dashboard):

- `SMS_HOOK_SECRET`: the hook secret Supabase shows when the hook is created (`v1,whsec_...`).
- `SMS_HOOK_DB_SECRET`: a long random value, stored once with `select private.set_integration_secret('sms_hook', '<value>');`.
- `SMS_TEMPLATE` (optional): the message text with `{code}`. It must match the DLT-registered template exactly. The default is `{code} is your RentMate verification code. It expires in 5 minutes. Do not share it.`

Supabase dashboard, for each project (owner approval required):

- Authentication → Hooks → Send SMS: HTTP, URL `https://<api domain>/api/v1/hooks/send-sms`. Copy the generated secret into `SMS_HOOK_SECRET`.
- Authentication → Providers → Phone: enable phone, but keep **phone sign-up and phone sign-in off**: RentMate signs in by email and uses phones only for verification. SMS OTP expiry 300 s.
- Authentication → Rate limits: set the SMS limit explicitly (it applies before the hook's own limits).
- Switch the Send SMS hook on **before** configuring any SMS provider in Supabase itself; otherwise codes could be sent without the hook's limits.

## Blocked until approved

- **SMS provider.** None is chosen, contracted or configured, and no code in this build sends a real SMS. The hook has `sender: null`. Adding a provider means:
  - one class implementing `SmsSender` (`send({ to, text })`, throwing on failure);
  - its credentials as server-only settings;
  - tests.
- **TRAI DLT registration (India).** The principal entity, the 6-character sender ID (header) and the exact OTP content template must be registered on a DLT platform through the provider before any SMS can be delivered to Indian numbers. `SMS_TEMPLATE` must then match the registered template.
- **Supabase settings above,** applied to staging first, then production.
- **A staging check.** The hook reads the destination from `sms.phone` and checks it against `user.new_phone` (the field names in Supabase Auth's `SendSMSInput` and user types; for a phone change Auth sets the pending number to the destination before calling the hook). A staging run with a test number must confirm the code reaches the new number and that a refusal's message reaches the app.

## Rollback

- **Code:** revert the web form and the hook route. Android is unchanged.
- **Database:** `docs/rollback/20261218_sms_hook_limits.rollback.sql`. Switch the Send SMS hook off in Supabase first, or every code is refused.
