# Admin Collections

Open **Finance → Collections** (`/billing/collections`) to see how much was billed, paid and still due for a term. Open a class to see students with issued invoices, then select a student for their balance, payment sources and fee reductions. The [First Bell design](https://doop.design/c/yDCUiwC-AF?page=tTekpARw1y) puts the classes with the most still due first. The inspector opens at the side on desktop and fills the screen on phones. Close it to return to the same class and term. Billing & Invoices remains the place to manage invoices and record payments.

## Access and data

The Admin route and Convex queries require `finance.reports.view`. The page uses the default-school workspace and does not add branch switching. Finance staff can choose a term without academic management permissions. The term selector defaults to the current academic term, or the latest available term if none is active.

`billingCollections.listCollectionTerms` reads the school's academic sessions, terms and billing currency. `getCollectionsOverview` reads the existing invoice projections in the selected school, session, term and currency. It excludes draft and cancelled invoices and returns amounts in minor units. Waivers and discounts reduce the bill; they do not count as payments. Earlier payments without a recorded source remain separate rather than being attributed to families. Class counts include each student with an issued invoice once, even when they have several invoices. The photo grid uses the existing school-scoped lookup for those students. The inspector shows the original billed amount, before discounts and waivers.

No new tables, fields, indexes or money writes. The overview keeps the existing 750-invoice read limit and shows an unavailable state rather than a partial total when that limit is exceeded. Paged whole-term summaries and in-place payment or sponsor-credit actions are follow-ups.

## Browser acceptance

Use an isolated QA school on a backend that has `listCollectionTerms`. Sign in as a Finance-only bursar. From Finance, open Collections, switch between a populated term and an empty one, open a class, and compare a student's outstanding balance with Billing & Invoices in the same currency. Use a fixture with both a sponsor payment and a waiver to check that only the payment contributes to collected funds. Check that a bill covered entirely by reductions shows Fully reduced, not Paid. At narrow phone widths (320–390 CSS px), check that the class view has a 44 px back arrow named All classes and that the currency stays beside the term. At wider widths, check that the back button shows its label. On phones, also check the photo grid, full-screen inspector and Close button. Repeat the overview and inspection in dark mode. On desktop check keyboard entry, Escape and focus return. Verify that a staff account without Finance reports cannot see the link or open the route. No payment or provider write is needed for these checks.
