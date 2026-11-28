# RentMate: Play Store readiness (Delhi and Bengaluru launch)

Status on 2026-11-28, branch `feature/rentmate-testing-apk`. Nothing here has been deployed or published.

## Ready in code

| Area                 | State                                                                                                                                                                                                                                                                                                           |
| -------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Package, SDK levels  | `com.shivaayetechnologies.rentmate`, targetSdk 36, compileSdk 37, minSdk 24 (Play requires targetSdk 35+).                                                                                                                                                                                                      |
| Permissions          | Camera and microphone (calls, photos) only when used. No location, contacts, SMS or overlay permission: members pick an area instead of sharing GPS.                                                                                                                                                            |
| Age                  | 18+ declaration gate before any feature; under-18 ages refused by the database.                                                                                                                                                                                                                                 |
| Contact-detail guard | Phone numbers, emails, UPI IDs, links, social handles and "add me on WhatsApp" phrases (English, Hinglish, Hindi) are refused by the database in chat, booking chat, likes, profiles and companion listings.                                                                                                    |
| Bookings             | Verified companions only, public places only. Tokens are held, never paid in advance. Released when the companion enters the member's check-in code at the meetup; returned automatically if no code is entered within 60 minutes of the start. Companions can dispute, which freezes the hold for a moderator. |
| Tokens               | No cash value, not transferable, not withdrawable. Live purchases, cash conversion and payouts are switched off.                                                                                                                                                                                                |
| Calls                | Voice and video calls inside chat only, between matches. Live streaming removed from the app. Token charging for calls is built but switched off (`call_metering_enabled = false`).                                                                                                                             |
| Data safety          | Account deletion in app, photos private by default, no ads SDK, no analytics SDK.                                                                                                                                                                                                                               |

## Founder actions before submission (cannot be done from here)

1. Push this branch and open the PR (this session's GitHub access is read-only; a git bundle is provided).
2. Merge after review, then run the "Android device APK" workflow to build a signed test APK and install it on a phone.
3. Apply the new migrations to a staging Supabase project first (never production without approval):
   `20261128090000_contact_info_guard.sql`, `20261128100000_booking_otp_release.sql`.
4. Decide whether calls should charge tokens now. Turning it on is a reviewed migration plus updating the
   `token_wallet.sql` assertion that it is off.
5. Play Console: create the app, fill the Data safety form from the table above, content rating questionnaire
   (dating/social, 18+), target audience 18+, privacy policy URL, and the "Dating" app category policy declarations.
6. Upload to Internal testing first, then Closed testing with Delhi and Bengaluru testers.

## Known gaps

- The free preview limit on Nearby and Vibes (6 people) is enforced in the app, not the database.
- The guided happn-style sign-up is the existing profile completion checklist, not a new multi-step wizard.
- No device test of this round has been run; CI has not run on these commits.
