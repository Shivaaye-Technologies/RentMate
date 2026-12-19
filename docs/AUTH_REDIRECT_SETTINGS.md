# Supabase Auth redirect settings for the Android app (required before shipping)

Recorded for deployment step H (seventh review, finding M: PKCE flow ids). **Not applied anywhere yet.** Nothing in this
repository changes Supabase settings; an operator makes these changes by hand in the Supabase dashboard of the
authoritative project (proposed: `wgoscvlghavqepaojeao`), after approval.

## Why

From this branch on, the Android app creates its Supabase client with
`auth.experimental.appendPkceFlowIdToRedirects: true` (`apps/mobile/src/lib/supabase.ts`). supabase-js 2.119 then adds
`?sb_flow_id=<id>` to every PKCE redirect it sends: the sign-up confirmation email, the password-reset email and Google
OAuth. The link that comes back is exchanged with the verifier of the flow that sent it, so a reset or confirmation
link still works after the member started (and closed) Google sign-in in between. Tested with the real installed SDK
(`apps/mobile/src/test/authRealSdk.test.ts`); without the setting that sequence fails.

Supabase matches redirect allow-list entries against the **whole** URL including the query string. An exact entry
such as `rentmate://auth/callback` stops matching `rentmate://auth/callback?sb_flow_id=…`, and Supabase then redirects
to the Site URL instead of the app. So the allow-list must change **before** a build with this setting is installed.

## Changes (Supabase dashboard → Authentication → URL Configuration)

| Setting       | Required value                                                                                             |
| ------------- | ---------------------------------------------------------------------------------------------------------- |
| Redirect URLs | `rentmate://auth/callback**` and `rentmate://auth/reset**` (wildcards; they also match the old exact URLs) |
| Site URL      | The website's https origin (currently reads `Https://localhost:3000` on staging; fix the case and host)    |

Order: wildcard redirect URLs first, then ship the app build. The wildcards also accept links from older builds
without `sb_flow_id`, so changing them first is safe.

Related step-H items, unchanged by this review: the Google provider enabled with the Google Cloud OAuth client, whose
authorized redirect URI is `https://<project-ref>.supabase.co/auth/v1/callback`; SMTP for confirmation and reset emails.

## How to verify after the change (on a device, with the staging build)

1. Request a password reset, then tap "Continue with Google" and close the browser, then open the reset email's link:
   the app must open the new-password screen (not the website, not "open the link on the same device").
2. Sign up with email, open the confirmation link: the app signs in.
3. Continue with Google: the account chooser opens and returns to the app signed in.

Until these pass on a device, the redirect fix is **not** verified against the hosted project.
