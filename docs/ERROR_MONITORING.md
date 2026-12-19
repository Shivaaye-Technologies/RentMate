# Error monitoring

The API, the background worker and the website report errors through a provider-neutral interface. No monitoring vendor is chosen in this build, no account is created, and no address or key is in the code.

## Configuration

| Setting                   | Where                        | Meaning                                                                                                                            |
| ------------------------- | ---------------------------- | ---------------------------------------------------------------------------------------------------------------------------------- |
| `MONITORING_INGEST_URL`   | API and worker (server only) | An https URL that accepts JSON error events. Unset: monitoring is off, and nothing is sent.                                        |
| `MONITORING_INGEST_TOKEN` | API and worker (server only) | Optional bearer token for that URL. Treated as a secret: it is never logged or included in an event.                               |
| `MONITORING_ENVIRONMENT`  | API and worker               | For example `production` or `staging`. Defaults to `NODE_ENV`.                                                                     |
| `MONITORING_SAMPLE_RATE`  | API and worker               | Share of events sent, 0 to 1 (default 1).                                                                                          |
| `VITE_MONITORING_URL`     | Website build                | A public, write-only https ingest URL for browser reports. Never a secret: it ships in the page. Unset: browser monitoring is off. |
| `VITE_RELEASE`            | Website build                | Release label (for example the commit).                                                                                            |

The API also tags events with the first 12 characters of `RENDER_GIT_COMMIT` when Render provides it.

Before setting `VITE_MONITORING_URL`, add its host to `connect-src` in the website's Content-Security-Policy in `render.yaml`. Otherwise the browser blocks the reports.

## What is reported

The **API** reports:

- every unhandled server error (the 500 answer). Client errors raised before a route runs, such as malformed or oversized JSON, are answered 400 or 413 and never reported: anyone can cause them, and their messages quote the request body;
- unhandled promise rejections and uncaught exceptions. Both are flushed, then the process exits as Node would by default, and the full stack stays in the local log.

The **worker** reports a job that still fails after its retries, and the **API** does the same when it runs the jobs itself. The **website** reports uncaught errors and unhandled promise rejections, with at most 10 reports per page load.

## What never leaves (enforced by `apps/api/src/monitoring.ts` and `apps/web/src/monitoring.ts`)

- **An allowlisted shape only:** error name, message and a stack trimmed to 4,000 characters; level and tags; a few extra values; the request method; the route as a template of the documented API paths (every other path segment becomes `:param`); and a pseudonymous account id (a UUID).
- **No request data:** never request bodies, query strings, URL fragments, headers, cookies, IP addresses, form values or browser storage.
- **Sensitive keys removed:** any key that looks sensitive is replaced by `[redacted]` at any depth. That covers:
  - passwords, secrets, tokens, OTPs and codes, PINs and keys;
  - card, bank, IFSC, UPI and Razorpay fields;
  - Aadhaar, PAN, passport, licence and identity documents, and selfie or liveness data;
  - date of birth, phone, email, address and coordinates;
  - sessions, cookies and authorisation.
- **Values scrubbed:** text is scrubbed of:
  - configured secret values, credentials inside URLs, and every URL query string and fragment;
  - the value after sensitive names (`token=`, `code:`, `password=`, `pin`, `cvv` and similar);
  - bearer tokens, JWTs, long hex or base64 strings;
  - email addresses (also URL-encoded) and UPI ids;
  - phone, card and Aadhaar-like numbers, PAN and IFSC codes, and Razorpay payment, order and key ids;
  - any run of 4–8 digits, even glued to letters (OTPs).

  Numbers of six digits or more in extra values become `[number]`, and a key that is itself personal data becomes `[key]`. Names, street addresses and other free text that matches none of these rules are not detected in free text. Sensitive keys cover them in structured values, so pass personal data only as keyed values, never inside messages.

- **Size limits:** values are capped (message 500 characters, other values 300) and objects at depth 4.
- **Never breaks the app:** sending never throws and never delays a response. Every send has a 3-second timeout, and failures are dropped. The browser sends without cookies (`fetch` with `credentials: "omit"`, not `sendBeacon`).

The tests prove each of these rules: `apps/api/test/monitoring.test.ts` and `apps/web/src/monitoring.test.ts`. The job runner's own error cleaning is tested in `apps/api/test/jobsRunner.test.ts`.

## Choosing a vendor (blocked: owner decision)

Any service that accepts a JSON POST works with the server settings. A vendor whose ingest uses its own envelope format (a DSN, for example) needs a small transport added next to `HttpJsonTransport`. That is a few lines, behind the same redaction.

Before switching monitoring on:

1. Choose the vendor and the data region.
2. Sign their data-processing terms.
3. Add their ingest host to the CSP.
4. Set the variables above, keeping secrets in Render's dashboard only.
5. Check one test event end to end on staging.

To turn monitoring off, unset `MONITORING_INGEST_URL` and `VITE_MONITORING_URL`.
