# Legal and compliance page drafts

> **DRAFTS — NOT LEGALLY REVIEWED — DO NOT PUBLISH.** Nothing here is legal advice or a statement that RentMate meets any law. Every page needs review and approval by the owner and qualified Indian counsel before it replaces the live pages in `apps/web/public/`.

The live pages (`apps/web/public/privacy.html`, `terms.html`, `safety.html`, dated 23 October 2026) predate tokens, payments, bookings, verification and maps. These drafts describe the product as built on branch `feat/web-launch-blockers`, so that counsel can start from accurate facts.

| Draft                                | Replaces or adds                               |
| ------------------------------------ | ---------------------------------------------- |
| `privacy-policy.draft.md`            | replaces `privacy.html`                        |
| `terms-of-use.draft.md`              | replaces `terms.html`                          |
| `tokens-payments-refunds.draft.md`   | new page: tokens, payments, escrow and refunds |
| `complaints-and-grievances.draft.md` | new page: complaints and grievance escalation  |

`safety.html` stays as it is, apart from a link to the complaints page once that page is published.

## Owner and counsel must supply or confirm (placeholders are in square brackets)

- **Legal entity:** name, registered address, CIN, GSTIN and the contact email.
- **Grievance Officer:** name, address, email and response times. The draft proposes 24-hour acknowledgement and 15-day resolution as a starting point for counsel, not as a statement of what the law requires.
- **Lawful basis and consent wording for each data use.** In particular: identity documents, selfies and liveness checks, verified gender, and precise meeting places.
- **Retention periods:** for financial records (the draft says "as long as tax and accounting law requires"), verification results, reports, the SMS log (account and number hash cleared after 30 days; the remaining rows: [confirm period]), booking chat messages and written reviews (both currently kept after account deletion without the profile).
- **Vendors not yet chosen:** identity verification, SMS (with TRAI DLT registration), error monitoring, payouts. Each is named generically until chosen, and each needs a data-processing agreement.
- **Money rules:** token prices and GST treatment; the late-cancellation rule (the code knows a "free cancellation" window, and its refund effect must be confirmed); refund rules for unused purchased tokens; and what happens to a deleted account's remaining balance or unpaid earnings.
- **The companion withdrawal minimum of USD 50.** This is the owner's decision; it is not yet enforced in code, and withdrawals are switched off.
- **Gender-based pricing (the "female first month" rule).** It is switched off pending legal review and is not described in the drafts.
- **Whether calls are ever recorded.** The product records none; the drafts say so.

## Before publishing

1. Counsel review, and the owner's written approval of each page.
2. Fill every placeholder and remove every `[confirm: …]` note.
3. Convert the pages to the site's HTML style, set the "Last updated" date and link them from the app footer.
4. Re-check that each statement still matches the code at release, for example that withdrawals are still off.
