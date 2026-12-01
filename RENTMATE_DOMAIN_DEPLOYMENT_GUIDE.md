# RentMate domain and production deployment guide

No production domain has been provided. `<WEB_DOMAIN>` (e.g. the site members open) and `<API_DOMAIN>` are
placeholders. Nothing in this guide has been executed: DNS, secrets and production databases were not touched.

## 1. Services (render.yaml)

| Service        | Type                               | Build                                               | Start / publish                               | Health                                              |
| -------------- | ---------------------------------- | --------------------------------------------------- | --------------------------------------------- | --------------------------------------------------- |
| `soulmate-api` | Node web service, region Singapore | `npm ci --include=dev && npm run build -w apps/api` | `npm start -w apps/api`                       | `/health` (liveness), `/ready` (Supabase reachable) |
| `soulmate-web` | Static site                        | `npm ci --include=dev && npm run build -w apps/web` | `apps/web/dist`, SPA rewrite to `/index.html` | n/a                                                 |

Both deploy only from `main` (reviewed code). Upgrade the API from the free plan before launch: free instances sleep.

## 2. Environment variables

API (`soulmate-api`). Everything here is server-only. Never prefix any of these with `VITE_`.

| Variable                                                                         | Purpose                                                                          |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------------------------- |
| `NODE_ENV=production`, `PORT`                                                    | Runtime                                                                          |
| `CORS_ORIGINS`                                                                   | `https://<WEB_DOMAIN>,https://www.<WEB_DOMAIN>` (exact origins, comma-separated) |
| `SUPABASE_URL`, `SUPABASE_ANON_KEY`                                              | Verify member sessions; calls run as the member                                  |
| `LIVEKIT_URL`, `LIVEKIT_API_KEY`, `LIVEKIT_API_SECRET`, `LIVE_WEBHOOK_DB_SECRET` | Calls                                                                            |
| `GOOGLE_PLAY_*`, `BILLING_DB_SECRET`                                             | Android purchases (sandbox until approved)                                       |
| `BOOKING_JOBS_DB_SECRET`                                                         | Expiry, no-show refunds, settlement, map-coordinate purge                        |
| `GOOGLE_MAPS_SERVER_KEY`                                                         | Places API (New) + Routes API                                                    |
| `PLACES_DB_SECRET`                                                               | Saving verified meeting places                                                   |

Web (`soulmate-web`). These are public by design: Vite builds them into the page.

| Variable                                      | Purpose                                              |
| --------------------------------------------- | ---------------------------------------------------- |
| `VITE_API_URL`                                | `https://<API_DOMAIN>`                               |
| `VITE_SUPABASE_URL`, `VITE_SUPABASE_ANON_KEY` | Publishable key; RLS protects data                   |
| `VITE_GOOGLE_MAPS_BROWSER_KEY`                | Referrer-restricted Maps JavaScript key              |
| `VITE_GOOGLE_MAPS_MAP_ID`                     | Optional                                             |
| `VITE_WEB_PUSH_PUBLIC_KEY`                    | VAPID public key (the private key stays server-side) |

`npm run test:bundle-secrets` proves none of the ten server secrets reach the web bundle.

## 3. DNS

1. In Render, add the custom domains: `<WEB_DOMAIN>` and `www.<WEB_DOMAIN>` on `soulmate-web`, and `<API_DOMAIN>`
   (e.g. `api.<WEB_DOMAIN>`) on `soulmate-api`.
2. At the DNS provider:
   - apex `<WEB_DOMAIN>`: the A record (or ALIAS/ANAME) Render shows for the static site;
   - `www`: a CNAME to the static site's `onrender.com` host;
   - `api`: a CNAME to the API's `onrender.com` host.
3. Remove conflicting AAAA records. Add a CAA record allowing Let's Encrypt and Google Trust Services if a CAA record
   already exists.

## 4. HTTPS, redirects and canonical domain

- Render issues and renews certificates automatically once DNS resolves. HSTS (`max-age=31536000; includeSubDomains`)
  is already sent. Add `preload` only after every subdomain is HTTPS-only.
- Pick one canonical host, e.g. apex. In Render, redirect `www` to the apex with 301 and keep `http`→`https` on.
- Set `<link rel="canonical">` and Open Graph URLs to the canonical host if they are added.

## 5. Content-Security-Policy and headers

`render.yaml` sends CSP, X-Frame-Options, nosniff, Referrer-Policy, Permissions-Policy and HSTS. When the domains are
known, update `connect-src`:

- add `https://<API_DOMAIN>`;
- remove `https://*.onrender.com` once the API is on its own domain;
- add any custom Supabase or LiveKit domain.

Google Maps entries are already present. `geolocation=(self)` is required for "Use my location".

## 6. Supabase production

1. Back up the database before any migration. Apply migrations to a staging project first:
   `npm run test:db` and `npm run test:rollback` must pass, and each migration has a rollback script under
   `docs/rollback/`.
2. Auth URL configuration:
   - Site URL: `https://<WEB_DOMAIN>`;
   - Redirect URLs: `https://<WEB_DOMAIN>/**` (and `http://localhost:5173/**` on staging only).
3. Email templates and SMTP sender on the `<WEB_DOMAIN>`, with SPF, DKIM and DMARC records.
4. Integration secrets, stored once each:
   - `livekit_webhook`
   - `play_billing`
   - `booking_jobs`
   - `places`
5. Advisors: run the security and performance advisors and resolve warnings.

## 7. OAuth and callback URLs

- Supabase Auth callback: `https://<project>.supabase.co/auth/v1/callback`. Add it to any OAuth provider you enable.
  None is enabled today.
- LiveKit webhook: `https://<API_DOMAIN>/api/v1/live/webhook`.
- Google Play RTDN: `https://<API_DOMAIN>/api/v1/billing/google/rtdn?token=<GOOGLE_PLAY_RTDN_TOKEN>`.

## 8. Google Maps domain restrictions

- Browser key HTTP referrers: `https://<WEB_DOMAIN>/*`, `https://www.<WEB_DOMAIN>/*`, and the Render preview URL while
  testing. API restriction: Maps JavaScript API.
- Server key: API restriction to Places API (New) and Routes API, plus an IP restriction if Render static outbound
  IPs are available.

## 9. CORS allowlist

`CORS_ORIGINS` must list exact origins (scheme + host, no trailing slash). Do not use `*`. The API rejects other
origins in the browser; authenticated routes also require a valid Supabase session.

## 10. Health checks and monitoring

- Render health check: `/health`. Readiness: `/ready` (503 when Supabase is unreachable).
- Watch the following:
  - the API logs for `[api] booking … failed` job lines;
  - Google Cloud quota alerts;
  - Supabase logs and advisors.

## 11. Release and rollback

1. Merge the reviewed PR(s) to `main`. Render deploys both services.
2. Apply the database migrations before the web deploy that reads new columns. The web booking list selects the new
   meeting-place columns.
3. Smoke-test with `RENTMATE_WEB_RELEASE_CHECKLIST.md`.
4. Rollback:
   - application: in Render, roll back each service to the previous deploy;
   - database: run the matching `docs/rollback/*.rollback.sql` by hand, newest first, after a backup, and only if the
     app was rolled back first;
   - DNS: keep the previous `onrender.com` URLs working as a fallback.
