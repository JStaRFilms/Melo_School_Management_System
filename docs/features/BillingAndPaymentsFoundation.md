# Billing and Payments Foundation

**Status:** Implemented

## Goal

Give the school admin workspace real school-fee billing data structures, invoice generation, manual payment capture, school-scoped Paystack setup, gateway webhook handling, and collections visibility so finance screens can be built on top of stable backend contracts.

## Scope Boundary

This feature is for **school billing only**:

- student fee plans
- student invoices
- manual school payment capture
- school-scoped Paystack setup and payment-link handoff
- online payment initialization and webhook verification
- admin collections visibility

It does **not** include platform SaaS subscription billing.

### Routing Model

The current implementation now uses a **per-school Paystack merchant** model:

- each school can store its own Paystack merchant credentials
- billing settings choose the active merchant mode (`test` or `live`)
- payment initialization resolves the secret by `schoolId` and active mode
- webhook verification resolves the candidate school invoice context first, then verifies with the correct school-specific secret
- school billing remains separate from any future platform SaaS billing flow

## Components

### Server
- `packages/convex/schema.ts`
- `packages/convex/functions/billing.ts`
- `packages/convex/functions/billingGateway.ts`
- `packages/convex/functions/billingProviders.ts`
- `packages/convex/functions/billingShared.ts`
- `packages/convex/functions/billingWebhooks.ts`
- `packages/convex/http.ts`

### Client
- `apps/admin/app/billing/page.tsx`
- `apps/admin/app/payments/paystack/return/page.tsx`
- `packages/shared/src/workspace-navigation.ts`
- `packages/shared/src/components/WorkspaceNavbar.tsx`

## V2 ledger backend

`postLedgerEntry` in `packages/convex/functions/billingLedger.ts` writes an entry and updates the invoice in the same Convex transaction. The ledger uses integer kobo. Existing invoice and receipt APIs still use naira. A request key prevents duplicate submissions; provider and settlement reference identify one payment across manual and Paystack recording. For an offline copy of a provider transfer, use the provider's original reference. A different reference cannot identify the same payment.

Finance APIs:

| Module | API contract |
| --- | --- |
| `billing` | `previewManualPaymentReversal` and `reverseManualPayment` require school-scoped manual payment permission. The preview resolves the original ledger entry and projects the invoice change. The mutation checks the reviewed invoice version when supplied and posts one compensating entry per request key. It keeps the original payment and records the reason and references in the audit log. It does not send a refund. Old receipts without a matching payment ledger entry are blocked. |
| `billingClassBills` | Preview and issue itemized bills for up to 50 selected students in a class and term. These invoices have `origin: "adhoc"` and no `feePlanId`. Issuance rechecks enrollment. Internal class repair previews and rechecks up to 50 documented-arrears invoices in one school. It applies the billed session's canonical class, audits the old and new class and skips invoices that already match. No invoice amounts or receipts change. |
| `billingRuns` | [Review, confirm and resume one-off bills across classes](MultiClassBillingRuns.md). The backend keeps exact recipients and issues at most 25 per transaction, with no background worker. This API has no client in this slice. |
| `billingApprovals` | Preview waivers and sibling discounts, then request approval. A second person with `finance.waivers.approve` can approve or reject. The approval records the exact invoice versions, amounts and reason. A change to an invoice requires a fresh approval. Direct fee-plan invoice issuance no longer accepts a nonzero waiver or discount. |
| `billingCredits` | Record a prepaid sponsor deposit and allocate it later across invoices. Reverse an allocation to restore available credit. A deposit can be reversed only after its allocations have been reversed. The original receipts do not change. |
| `billingReconciliation` | Page through verified transfers that need matching. Preview how much will apply to the invoice and how much will remain unapplied. The invoice must be open and the currency and current Paystack mode must match. A checker can replace an incorrect V2 manual bank receipt. The original, its reversal, and the verified replacement are kept. |
| `billingCollections` | Read expected, collected and unpaid amounts, class progress, funding totals and student status for a school, term and currency. Expected is net of approved relief; unallocated credit is not collected tuition. Historical payments without funding data are shown as unattributed. Use `getCollectionsPage` beyond 750 invoices and sum rows by class and student before assigning status. |

To receive inbound Paystack charges that have no Melo checkout reference, register `/webhooks/payment/<schoolId>/<mode>` on that school's Paystack merchant, where `<mode>` is `test` or `live`. Melo verifies the charge with that merchant's key before queuing it. It does not use payload metadata to choose an invoice or count outbound Paystack transfers as tuition. The existing `/webhooks/payment` endpoint still accepts payments tied to a Melo checkout reference. Event retries are tracked separately for each merchant mode. If test and live charges share a reference already posted to the ledger, the later charge stays in the matching queue instead of crediting an invoice twice.

### Outstanding fees (#236)

In Admin Billing, open an unpaid invoice and choose **Review fee allocation**. Enter the amount to review. The preview separates the exact school fee credit from estimated checkout fees. The review shows each included bill, its due date, and its balance before and after the proposed allocation. **Review current fees** checks again and replaces any changed split. This action cannot start or record a payment.

`billingOutstandingFees.previewOldestFirstPayment` requires school-scoped payment-recording access. It reviews one student’s unpaid bills in the same school and currency through the selected bill’s term. Earlier terms come first. Within each term, bills are ordered by due date, then issue date, then stable ID, regardless of how they were recorded. Paid, fully reduced, void and draft bills are not targets. The review refuses ambiguous periods, duplicate references, inconsistent balances, excess payments and incomplete history. Its version covers every eligible bill, even those receiving nothing.

In Billing → Invoices, authorized staff can choose **Review documented arrears**, find the student by name, admission number, or class, and select a session and term. Search uses the selected session, or the active session before a selection. The new invoice appears in Collections under the student’s class for the billed session. No existing invoice is needed for that period. The same action on an issued invoice opens the review with the student and period already selected. A source reference already used for this student or matching an invoice reference is refused. Reviewing and recording require Billing and Collections to be enabled and school-scoped invoice-issuing permission. They do not require Family Portal or online payments. Recording requires a matching review and confirmation that the source is not already billed. The writer creates one unpaid charge with a generated `OF-` reference, separate from the school reference, balance date and reason. It creates no payment or receipt and leaves prior bills intact. Staff can choose an active NGN bank account or use the school default. The review shows masked details, and recording saves the reviewed instructions on the new invoice for statements and PDFs. If there is no default and staff leave the selection blank, the invoice is recorded without bank instructions. Changes to the student’s class for that session or to the reviewed account require a fresh review.

An authorized guardian can review the full eligible list in Portal Billing. Mode B prices only the oldest unpaid commercial period with the existing term or session key. It stops before the first change between tuition and other fees, which use different prices. Later bills show zero applied. The same checkout initializer checks the guardian’s confirmation, reserves one original reference, and freezes the exact net school amount and price before calling Paystack. An unresolved reference blocks another oldest-first checkout for that student. Where the school allows part payments, guardians can pay one bill in full and leave later bills unpaid. Any later bill receiving a part payment must meet its own minimum and allow part payments. Settlement and refunds use the stored period; bills left over need a fresh review and another confirmation.

Verified posting uses `postLedgerEntry` for one settlement and one immutable receipt, itemized with each allocation and its balance at posting. Refunds undo the latest allocation first; a full reversal compensates only what remains applied. If a reviewed bill changes, Portal shows **Payment received, not yet applied** with the original reference and no receipt. Authorized staff can look up that reference in Payments and review the split again. Recovery cannot reprice, use a different reference, or move school credit to another commercial period. A newer bill paid in the meantime can still define the scope of a verified recovery, but cannot receive any of the payment.

The Admin and guardian reviews can run without payment activity. Starting an oldest-first Paystack checkout still requires `MELO_OLDEST_FIRST_ENABLED=true`, Mode B, and an active Paystack subaccount for the selected mode. Oldest-first payment recovery writes also require the flag; leave it unset until release approval. A guardian can resume a known checkout from the original payment reference if its allocation is still current, even if a fresh quote would show a different fee. If Paystack definitively rejects checkout initialization, the guardian can start a new checkout. A timeout, server error, or non-success status on an existing checkout does not release the original reference. Before live rollout, require documented provider evidence that a reference can no longer be charged and a way to resolve that reservation safely. Do not infer this from elapsed time, abandonment or a missing provider record.

### Family Portal billing acceptance

On a synthetic parent account with an unpaid bill, verify **Pay now** opens the oldest-first review when that checkout path is enabled. The review shows the amount, fees and allocation before **Confirm and continue to Paystack**. Close without confirming; no checkout should start. On a direct-checkout bill, the quoted payment button likewise comes before transfer details. Expand **Bank transfer details** and check that the issued account and payment reference are still visible. For a transfer-only bill, check that the details or school contact fallback are visible without expanding anything; if the fee review is offered without checkout, its action is **View unpaid fees**. Settled bills have neither payment action nor transfer details. Check phone and keyboard access without initiating a provider payment.

For optional fees, issue a synthetic fee plan with a required item and an add-on. In the linked guardian's **Bills**, verify the unchecked add-on is separate and the initial balance includes only the required fee. Change the add-on by keyboard, wait for the bill to update, then reload and check that the choice persists. Remove it and compare the balance with Admin. On a part-paid bill, check the explanation when removing an add-on would drop the total below what's paid. On a closed bill, check that only included add-ons appear. Use a pre-seeded unresolved checkout to test rejection; do not start a provider payment.

### Family Portal payment return

The authenticated Portal initializer records `checkoutOrigin: family_portal` and the invoice’s original session, term and checkout cadence on a new `billingPaymentAttempts` row. Existing attempts are not upgraded. The writer and return read match the stored period key to those IDs and the same invoice. A termly key names the term; an annual key names the session, so the snapshot also proves the original term. Changes to the active term or the school’s current cadence do not change this check. If period evidence is missing or conflicts, the return cannot confirm a receipt or a closing payment, but posting is unaffected.

In the same transaction that posts a family-funded Paystack payment, `postLedgerEntry` stores `closingInvoiceVersion` only when the matching, period-bound Portal payment takes the bill from a positive balance to zero. The receipt, amounts and routing are unchanged.

The return page rejects repeated parameters and conflicting reference aliases before any payment lookup. It reads the exact reference through `portal.getOwnPaymentReturn`. The server checks Portal access to the invoice and matches the attempt, immutable receipt, and ledger posting. The screen hides the balance and receipt while offline and waits for a new read after reconnecting, without automatically contacting Paystack again. **Paid in full** requires the same closing invoice version and no reversal or applied refund. An earlier partial payment does not become a closing payment after a later reduction. The exact receipt, when available, shows the amount applied at posting; the current balance and any reversal are shown separately. Confetti plays once per payment in the browser, across tabs with shared storage, and is skipped for reduced motion or when the browser cannot coordinate tabs. No email is sent from this screen.

Before rollout, an authorized operator can page through `previewOpeningBalances` and `reconcileOpeningBalances` on the confirmed backend. The preview reports mismatched old totals; the write skips those rows. The first ledger write also records a missing opening balance. Opening balances preserve historical invoice amounts and do not rewrite receipts. Run the operation on copied data before scheduling any production backfill.

## Data Flow

1. A school admin opens the billing workspace.
2. The dashboard query loads fee plans, invoices, payments, payment-attempt lifecycle rows, collections summaries, and recent gateway events for the current school.
3. The admin can create a fee plan with itemized charges, an installment policy, and optional class targeting.
4. The admin can bulk-apply a class-default fee plan to covered students for a selected session and term.
5. The admin can generate a student invoice from a fee plan for one-off or student-specific charges.
6. Manual cash or bank payments can be recorded against an invoice and automatically update invoice balances.
7. Admins can configure school-level billing defaults, choose the active Paystack merchant mode, and enable or disable online payments for the school.
8. School admins can save and validate per-mode Paystack merchant credentials from the billing workspace without exposing raw secrets back to the normal UI.
9. Online payment initialization is provided through a provider adapter, the admin can generate a front-desk payment URL, and the default return target is an authenticated Paystack callback page inside the correct workspace.
10. Every generated online payment link now creates a durable payment-attempt record that preserves the active merchant mode alongside the reference so pending references can survive cross-device handoff gaps.
11. Paystack webhook callbacks now resolve the candidate school invoice context first and verify the signature with the correct school-specific merchant secret before mutating invoice state.
12. The admin billing workspace can passively recheck pending references and surface whether they are still pending, verified, webhook reconciled, or need manual attention.
13. Admins can filter collections by class, term, invoice status, or search text.
14. Admins can open a selected invoice in a printable finance pack, generate or reuse a Paystack-first payment URL, and print the invoice with the URL and QR code.
15. Admins can open a printable student statement from an invoice row showing charge lines, payment date/times, invoice references, and calculated charge/payment/balance totals.
16. A billing manager can permanently delete a fee plan only when it has no application run and no generated invoice.
17. A billing manager can archive an active fee plan or restore an archived plan. Archived plans remain visible in the archive view but cannot issue invoices.
18. Staff with permission to manage fee plans and issue invoices can review and cancel one issuance batch. This does not archive the plan. See the cancellation rules below.


### Bill one student from a fee plan

In **Billing → Fee plans**, staff with invoice-issuing permission can choose **Bill one student** on an active plan in the selected branch. The drawer lists eligible classes and active enrollees for the selected session. The active session and term are selected when available. Choose an unbilled student by name or admission number. A bill for the same student, plan and term blocks new issuance even after a class move or cancellation; the picker shows its invoice number and any cancellation. Bulk class billing skips the same existing bills.

The charge uses the existing fee-plan ledger writer and saves the chosen transfer account, or falls back to the plan or school account. Leave the due date blank to use the plan’s first due-day setting. Issuing the bill creates no payment or guardian notification. Fee reductions still require the existing review and approval process. No schema changes are needed.

### Optional fee plan add-ons

New fee plan invoices (single or bulk) exclude unchecked add-ons from the amount billed, installment amounts at issuance, and unpaid balances. An explicitly selected item is included. Historical invoice items with no saved selection remain included; no migration is needed. A bill containing only unchecked add-ons stays open with nothing due.

Linked guardians can change add-ons under **Bills** in the Family Portal. Staff with `finance.invoices.issue` can do the same in **Invoice details** for their selected branch. The screens show the saved selection and balance, not a local estimate. Both mutations verify access on the server and reject changes to closed or draft bills, changes that would leave less due than the amount already paid, and changes while an unresolved checkout may cover the bill. Clearing the checkbox on an open bill reverses the selection through another adjustment, not by rewriting an old entry.

The existing `studentInvoices.lineItems[].isSelected` field holds the selection. The ledger records each change in kobo against the current invoice version and updates the invoice and audit trail in the same transaction. No schema or index changes are required.

### Billing guide, part payments and issuance batches

The read-only Billing guide shows the school's selected routing and Test or Live setting without returning account details or credentials. A verified payment, an invoice posting and a bank payout are separate events. The guide does not turn on payments or billing email.

A fee plan can allow part payments or require the full balance. The issued invoice stores that choice and any first part-payment minimum in kobo. Existing invoices without a snapshot keep the school routing default. The school-wide online payment settings still apply. The effective part-payment minimum is the highest of the ₦1,000 product floor, the server's checkout minimum and the optional first minimum when nothing is currently posted. A manual, sponsor or online payment counts once applied to the invoice. If reversals return the posted amount to zero, the first minimum applies again. Paying the full remaining balance never uses a part-payment minimum.

Batch cancellation uses the exact `feePlanApplicationId`. The preview separates cancellable bills from those with posted or unresolved payments and shows a notice count. Confirmation checks the reviewed version again, cancels via the ledger and records an audit event. Existing bills, payments and receipts remain in history. A retry of the same request returns the original result. Ordinary online checkout reserves its payment reference before contacting Paystack so the cancellation check can see it. Only eligible guardians of issued bills actually cancelled can be queued for email. Billing email starts off per school. See [school billing emails](ParentEmailNotifications.md#school-billing-emails-03g) for the Admin setting, guardian preferences and emergency pause. Use **Stop future billing** to archive the plan while leaving all existing bills payable if open.

## Database Schema

### `schoolBillingSettings`
- school-scoped billing defaults
- invoice prefix
- default currency
- default due days
- preferred gateway provider
- active payment provider mode (`test` or `live`)
- manual/online enable flags
- school-specific Paystack handoff configuration for admin/front-desk use

### `feePlans`
- school-scoped fee plan template
- line-item snapshot with categories and ordering
- installment policy snapshot
- class-targeting mode for class defaults vs manual extras
- target class ids for class-default plans
- active or archived lifecycle state; archived plans retain historical invoice links and can be restored
- derived usage counts in the billing read contract so the client does not guess whether deletion or revocation is safe

### `feePlanApplications`
- auditable bulk application runs for class-default plans
- captures school, plan, class, session, term, and created/skipped counts

### `feePlanLifecycleRuns`
- temporary server-owned continuation state for bounded deletion and revocation scans
- binds progress to the school, plan lifecycle version, actor, operation, and stable confirmation inputs so clients cannot skip ledger history or resume after an intervening restore/archive transition
- indexed by school and included in tenant, demo-school, and branch-split cleanup

### `studentInvoices`
- school-scoped invoice records for one student, class, session, and term
- fee-plan snapshot and totals
- balance, waiver, discount, and payment tracking fields
- optional revocation timestamp, actor, and reason on invoices cancelled through fee-plan revocation

### `billingPayments`
- immutable receipt for manual, gateway and sponsor allocation postings
- stores the original applied and unapplied amounts and reconciliation state
- read APIs derive reversed status from the compensating ledger entry

### `schema/v2Finance.ts`
- `ledgerEntries` stores opening balances, charges, receipts, relief, adjustments and reversals. Indexes scope request keys and settlement identities to the school.
- `approvalRequests` stores the proposed amounts and invoice versions along with the checker's decision and the IDs posted in that transaction.
- `sponsorCredits` tracks remaining prepaid funds and links to the original ledger entry. Allocation and reversal entries record changes to the credit.
- `unmatchedBillingTransfers` links verified events to receipts once a bursar matches them. `financeOperations` stores request keys for batches and duplicate receipt lookups.

### `billingPaymentAttempts`
- durable online-payment attempt records for generated Paystack links
- tracks pending, verified, webhook-reconciled, and manual-attention lifecycle states
- stores callback, gateway-reference, and reconciliation timestamps for cross-device follow-up

### `paymentAllocations`
- links a payment to an invoice allocation
- preserves audit visibility for applied amounts

### `paymentGatewayEvents`
- records verified gateway webhook activity
- stores raw payloads and signature verification status
- preserves merchant mode context for school-specific reconciliation
+
+### `schoolPaymentProviders`
+- school-scoped, mode-aware provider metadata for dashboard state
+- stores masked key state, readiness, validation timestamps, and active/pending secret references
+
+### `schoolPaymentProviderSecrets`
+- encrypted secret storage for school-scoped provider credentials
+- keeps secret material separate from normal UI-facing provider metadata

## Authorization and lifecycle rules

- `finance.fee_plans.manage` authorizes fee-plan creation, private draft recovery, archive, restore, and deletion.
- Revocation requires both `finance.fee_plans.manage` and `finance.invoices.issue` because it changes invoice state as well as the plan.
- Convex checks authorization and school ownership on every lifecycle mutation. Hiding UI controls is not an authorization boundary.
- A fee plan is deletable only if no `feePlanApplications` or `studentInvoices` row references it.
- Revocation never deletes invoice, payment, allocation, attempt, or gateway history.
- An invoice with a positive paid amount, or a `paid`, `partially_paid`, or `waived` status, blocks cancellation of that invoice. Other unpaid invoices from the same plan may still be cancelled.
- Manual payments cannot be recorded against a cancelled invoice. A verified gateway payment that arrives after revocation is preserved as a successful but unapplied, flagged payment without changing the cancelled invoice balance.
- Bulk deletion and revocation read bounded invoice pages through server-owned continuation runs, so clients cannot transplant cursors to skip financial history.
- Cancelled invoice balances remain preserved on the invoice record but are excluded from active school and household outstanding totals.
- Lifecycle changes write permanent finance audit events with canonical actor links where available and a resolved email snapshot for legacy actors, plus the target plan, result, reason where applicable, and affected invoice count; empty scan pages do not create audit noise.

## Past-due fees and individual bill cancellation

In Admin Billing, staff with `finance.invoices.issue` can type a school record reference or generate one, then review the past-due fee before posting it. Generating checks availability without reserving the reference. Confirming rechecks it in the same Convex transaction that posts the charge and creates an active `documentedArrearsReferences` claim. Claims are school-wide and ignore case and surrounding spaces. Existing invoice numbers are checked through the school invoice-number index. Past-due fees recorded before claims existed are still checked in the selected student's history; this change does not backfill other students' historical references.

The Invoice details drawer offers cancellation for an eligible unpaid past-due or ad hoc bill outside a fee-plan batch. Convex checks the same capability, school and reviewed bill version, and blocks cancellation when a payment or reduction is on record or a checkout is in progress. A confirmed cancellation adds a compensating ledger entry and an audit event, marks the bill cancelled without deleting it, and releases its reference claim in the same transaction. Retrying the same request does not post another cancellation.

## UX Direction

- Keep billing tasks compact and mobile-friendly for bursary staff.
- Show outstanding balance and collection status first.
- Make payment states obvious: manual, online, pending, verified, reconciled, unresolved.
- Keep invoice creation close to fee-plan setup so a school can move from template to bill quickly.

## Regression Checks

- Fee plans can be created without crossing school boundaries.
- Unused fee plans can be deleted, while any plan with an application or invoice reference cannot be deleted.
- Archived fee plans cannot generate direct or bulk invoices and can be restored by an authorized billing manager.
- Bulk revocation cancels unpaid invoices, preserves paid and partly paid invoices, and records late verified gateway payments as flagged and unapplied.
- Invoice generation respects the school context and the selected student/class/session/term.
- Manual payments only update the invoice they are attached to.
- Gateway webhooks are rejected unless the signature verifies.
- Dashboard filters do not leak another school's finance data.
- Platform subscription billing remains out of scope.

## Implemented Outcome

- The school admin app now has a live `/billing` workspace.
- Fee plans, invoices, and payment rows are backed by real Convex tables.
- Invoice balance calculations, waivers, and installment schedules are generated in backend code.
- Manual payment capture updates invoice balances and allocation history.
- School billing settings can be configured from the admin workflow, including invoice prefix, currency, due days, active merchant mode, and online-payment toggles.
- The admin billing workspace now includes masked per-school Paystack merchant setup, save, and validation flows for both test and live modes.
- A front-desk Paystack handoff flow can generate and share an invoice payment URL for the selected school invoice.
- The payment-link action is school-scoped and now defaults to workspace-aware Paystack return pages so cross-device payments do not bounce users into the wrong workspace.
- Admin and portal return pages now verify Paystack references only inside authenticated school or portal context instead of exposing a public verification surface.
- Durable payment-attempt records now preserve generated references and provider-mode context so the admin workspace can continue reconciling skipped-return or cross-device payments in the background.
- Paystack webhook verification now resolves the expected school invoice context and verifies with the correct school-specific merchant secret instead of a single global secret.
- Duplicate-event deduplication and payment event persistence remain wired through a dedicated HTTP action as a background fallback.
- The billing dashboard now exposes payment-attempt lifecycle states and recheck controls without mixing school billing with future platform SaaS billing.
- A provider-agnostic gateway adapter exists for future payment providers.
- Class-default fee plans can now be bulk-applied to a class for a session/term with duplicate prevention and audit history.
- The shared workspace navigation now includes a Finance/Billing section for admin users.
- Admin invoice rows now expose printable Invoice and Statement actions. The printable invoice includes line items, adjustments, due/issued date-times, balance, and a payment URL/QR code when a Paystack-first payment link exists or is generated from the print surface.
- The printable statement is student-scoped from the selected invoice and totals charges, applied payments, and balances from the school-scoped invoice/payment rows already returned by the billing dashboard.
- Payment history surfaces date and time in the admin billing UI so bursary staff can reconcile manual and online collections against exact receipt timestamps.
