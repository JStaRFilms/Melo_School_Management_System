# V2 Collections for larger terms

The existing Collections overview stops at 750 invoices. The new API lets Admin read a larger term in pages, then calculate exact totals and student balances from the complete set. It does not change the existing overview, term picker, invoice schema, ledger, or payment behavior.

## Frontend handoff

1. Subscribe to `api.functions.billingCollections.getCollectionsContributionPage` with the selected `schoolId`, `sessionId`, `termId` and `currency`. Use Convex `usePaginatedQuery` with `initialNumItems` no higher than 50. Keep loading while the status is `CanLoadMore`, even when a page returns no visible rows. Drafts, cancelled invoices, a different currency, and other classes can leave an empty page before the end.
2. Call `summarizeCollections(results, status)` from `@school/shared/collections-totals` on the hook's **current** result. It returns `null` until `Exhausted`. Don't store or append pages in a separate cache or add totals from independent calls; use the live subscription so invoice changes update the full set together. Show loading or an error until a complete summary is available. If duplicate invoice IDs or amounts outside safe integer precision are reported, show totals unavailable rather than a partial or rounded result.
3. For the student grid, use a separate subscription with the selected `classId` and pass that ID to `summarizeCollections`. The class result includes student names and available photos. The school-wide result has no student names or photos. The class totals and status use all included invoices for each student. A student with bills in two classes counts once in each class, based on the class recorded on each invoice. Show `waived` as Fully reduced, distinct from `paid`. A fully reduced balance has no net bill, no payment, and nothing outstanding.
4. Reset the subscription and summary when school, term, currency, or class changes. Keep the existing term picker; its `listCollectionTerms` addition is part of the read-only Admin branch and is not included here.

## Data and limits

The query requires `finance.reports.view` and a school staff account. It checks that the records match the selected school and term. It reads the existing invoice projections in the term index, at most 50 rows per query. Currency and optional class filtering happen within each page because the existing index has neither field. Draft and cancelled invoices are excluded. The query preserves Convex pagination and split metadata, and the reducer sums in integer minor units. Waivers and discounts reduce billed amounts rather than counting as collections. Payments without a recorded source remain unattributed.

This path reads every invoice in the selected term across pages. It limits work per query, not the total number of pages, and doesn't add a background job or store a second balance. Class drill-down uses the same term index; measure the subscription and payload on representative school data before rollout. A server-maintained summary would need a separate design and backfill if that cost proves too high.

## In-place actions

- **Record payment:** reuse `billing.recordManualPayment` and its `finance.payments.record_manual` check. It uses the existing billing workspace and ledger; the page must not show payment as recorded before the mutation succeeds. The existing API does not expose a manual-payment dry run, so keep the current invoice confirmation flow rather than presenting it as a preview-backed bulk or agent action.
- **Waivers and sibling discounts:** use `billingApprovals.previewWaiver` / `previewSiblingDiscountBatch`, `requestReliefApproval`, and `previewReliefDecision` / `decideReliefApproval`. Do not bypass the separate reviewer or exact invoice versions.
- **Sponsor credits:** use `billingCredits.previewSponsorCredit` / `recordSponsorCredit` and `previewSponsorAllocation` / `allocateSponsorCredit`. Use `previewLedgerReversal` / `reverseLedgerEntry` for corrections where permitted. Do not write to invoice balances directly.
- **Class bills:** `billingClassBills.previewAdHocClassBill` and `issueAdHocClassBill` already support this workflow.

No new actions or pages are included in this branch. Before wiring a write, confirm the selected school, the caller's write permission, and the corresponding invoice ID in Billing & Invoices. Use the existing workflow even when the action begins in Collections.
