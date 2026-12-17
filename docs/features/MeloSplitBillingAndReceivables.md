# Melo Split Billing, Programmatic Paystack Subaccounts & SaaS Receivables

**Status:** Implemented

## Overview

Melo supports two platform-assigned commercial payment routing modes per school:

- **Mode B — Melo Split Payout (`mode_b_split`, default for new schools):** Parent payments run through Melo's master Paystack account (`MELO_PAYSTACK_TEST_SECRET_KEY` / `MELO_PAYSTACK_LIVE_SECRET_KEY`) and automatically split to each school's verified Paystack Subaccount (`ACCT_xxx`) with `bearer: "account"` and exact `transaction_charge`. Schools never need to create or manage their own Paystack account.
- **Mode A — School Direct / Manual (`mode_a_direct`):** Schools either connect their own encrypted Paystack keys (see [PerSchoolPaystackMerchantRouting.md](./PerSchoolPaystackMerchantRouting.md)) or collect fees manually offline. Melo tracks the school's SaaS obligation on the exact same live receivables ledger.

Platform operators assign each school's routing mode, billing cadence (`termly` | `annually`), per-student SaaS rate, convenience fee percentage + cap (default `1%` capped at `₦500`), and partial-payment eligibility from `/commercial`.

## Split Pricing & Gross-Up Engine

All Portal checkouts, Admin front-desk payment links, Admissions purchases, and client previews share one pure integer-kobo engine: `packages/convex/functions/foundation/splitPricing.ts`.

### Paystack Nigeria Local NGN Gross-Up
Paystack local NGN fees are `1.5% + ₦100` (with the `₦100` flat fee waived strictly below `₦2,500`, and total fees capped at `₦2,000`). `grossUpPaystackLocalNgnKobo(targetNetKobo)` computes the smallest integer kobo gross total that leaves `>= targetNetKobo` after Paystack's fee, handling both the `₦2,500` waiver cliff and the `₦2,000` cap transition cleanly.

### Transaction Types & Proportional Partial Payments
Parents see a single merged **"Portal service fee"** line alongside the school fee (with an `(i)` explainer popover):

1. **Full tuition invoice payment (`requestedAmount === balanceDue`):**
   - If the student's period SaaS fee is unpaid (`meloSaasRemainingKobo > 0`), Melo's remaining SaaS fee is added **on top** of `balanceDue`, then Paystack processing is grossed up on top. The school receives `100%` of `balanceDue`.
   - If the student's period SaaS fee is already settled (e.g. second term on annual billing, or a second Bus/Books invoice), only the convenience fee (`1%` capped at `₦500`) + Paystack processing apply.
2. **Proportional partial tuition payment (`requestedAmount < balanceDue`):**
   - Subject to minimum floor (`₦1,000` and positive school payout guard so `transaction_charge < amount`).
   - When `meloSaasRemainingKobo > 0`: `meloSlice = round(meloSaasRemainingKobo × requestedAmount / balanceDue)` is taken **from inside** `requestedAmount`, `schoolAmount = requestedAmount − meloSlice`, and Paystack processing is added on top of `requestedAmount`.
   - Only `schoolAmount` is credited to `studentInvoices`; the remaining student SaaS balance stays tracked in `studentPlatformFeeLedger`.
   - If a parent pays the remaining balance later online, the remaining Melo slice is added on top and totals balance to the exact kobo. If the parent instead pays cash at the bursar's office, the remaining unpaid Melo slice automatically appears on the school's **Net Balance Owed to Melo**.
3. **Admissions & non-tuition payments:**
   - Never charge the per-student tuition SaaS fee; apply only the convenience fee (`1%` capped at `₦500`) + Paystack gross-up.

## Data Model

- **`schoolCommercialRouting`**: Platform-managed per-school routing mode, cadence, per-student SaaS rate, convenience fee bps/cap, partial-payment toggle, `testSubaccountCode`, `liveSubaccountCode`, `payoutBankAccountId`, and optional Melo bank transfer instructions.
- **`studentPlatformFeeLedger`**: Indexed by `(schoolId, studentId, billingPeriodKey)` (`term:<termId>` or `session:<sessionId>`). Tracks `targetKobo`, `collectedViaSplitKobo`, `remainingKobo`, `overcollectedKobo` (concurrent double-pay credit), and `status` (`unpaid` | `partially_paid` | `settled`).
- **`schoolReceivablesPeriodAggregates`**: Keeps payment totals and a roster snapshot per school, billing period, and payment mode. A student with no recorded enrollment status counts as active if the student record, class, and same-school student account are not archived. The school statement counts the active roster directly. The Platform summary recounts older or zero-count active snapshots within its scan budget; if it cannot complete the count, it reports the balance as unavailable. The next aggregate write for that active period and mode can save the corrected count. Historical roster snapshots are not revised.
- **`platformSchoolPayments`**: Direct School → Melo payments (`melo_` Paystack checkouts with zero split, plus Platform-cleared bank transfers).
- **Snapshot extensions**: `billingPaymentAttempts`, `billingPayments`, `admissionsPurchaseAttempts`, `schoolBankAccounts`, and `settlementLedgers` carry optional split breakdowns, subaccount codes, and estimated vs. actual Paystack fees (`actualPaystackFeeKobo`, `feeVarianceKobo`).
- **Refund accounting**: `settlementLedgers.refundedGrossKobo` tracks the verified total. Each immutable `ledgerEntries` payment refund links back to the original payment and records the cumulative school share in kobo. The invoice update and refund posting happen in one Convex transaction.

## Webhooks, Concurrency & Refunds

- **Webhook routing (`packages/convex/functions/billingWebhooks.ts` & `paymentDispatch.ts`):** References resolve to `billing`, `admissions`, or `melo_saas` along with their snapshotted `routingMode`. `mode_b_split` and `melo_` references verify HMAC-SHA512 using `MELO_PAYSTACK_TEST_SECRET_KEY` / `MELO_PAYSTACK_LIVE_SECRET_KEY`; `mode_a_direct` keeps using the school's encrypted Paystack secret.
- **Invoice accounting isolation:** Only `schoolAmountKobo` is applied to `studentInvoices`, preventing portal service fees from over-crediting tuition balances.
- **Portal checkout confirmation:** The parent confirms the quoted total, school credit, service fee, and remaining invoice balance. The server checks the quote against current pricing for the same invoice, currency, billing period, and payment mode before starting Paystack checkout. A quote can change even when the total stays the same.
- **Manual matching:** Enable the "Billing" and "Collections and ledger" modules for schools that need staff to match queued transfers. Staff also need the relevant finance permissions.
- **Concurrent double-pay protection:** If two simultaneous checkouts both collect a student's SaaS fee, the excess beyond `targetKobo` is atomically stored in `studentPlatformFeeLedger.overcollectedKobo` and `settlementLedgers.duplicateSaasCreditKobo`, automatically crediting the school's Melo balance.
- **Refunds & disputes:** Verified Paystack refunds and merchant-accepted disputes are recorded against the original settlement. A partial Mode B refund reduces the school payment in proportion to the original school share of the total charge. For Mode A, the refund reduces the school payment by the refunded amount. Unapplied credit is refunded first. Only the remainder reopens the invoice, and the original receipt stays unchanged. A full reversal removes the remaining invoice credit and reverses the related Melo fee credit. A school-specific Mode A webhook can accept a signed refund for an original charge reference before that charge is matched, even if a checkout in the school's other Paystack mode has the same reference. The refund is applied when the payment is posted in the refund's own mode. Older Mode A payments with a posted ledger entry but no settlement snapshot use the original ledger entry to apply cumulative refunds. Later provider evidence is kept on the verified gateway event rather than used to update the posted receipt.

## Paystack settlement clearing

- In Platform → Commercial → Settlements, an active Platform administrator selects one school and a UTC date range. Preview reads Paystack without writing. Apply reads it again and rejects changed proposals. A retry of the same confirmed request returns its saved result.
- Convex uses only the Melo Live key. A batch must identify the live subaccount and the batch's transaction list must corroborate the payment reference, currency, and Live mode. Melo matches these to the original split payment's saved destination, even if the school has changed payout accounts. Rows without sufficient or unambiguous evidence stay unchanged. Test payments and school-owned merchant accounts are outside this sync.
- Convex updates clearing status, batch ID and date on `settlementLedgers`. It saves each successful request in `paystackSettlementSyncRuns` and logs the run and its changes to `auditEvents`. It leaves receipts, amounts, and append-only refund/dispute legs unchanged. Admin → Finance → Settlements shows the batch ID and Paystack-reported payout date where available; test payments are marked separately.
- The daily job runs at 07:15 UTC and checks the last seven UTC dates for active schools. Before enabling it, use an approved Live read-only preview to confirm Paystack's subaccount batch and transaction response for the merchant. Use the Platform date range for older payouts. No automatic retry sends or initiates a payout.

## Programmatic Paystack Subaccounts

In `apps/admin/app/billing/components/BankAccountsPanel.tsx`:
1. Fetches Nigerian banks from Paystack with `listNigerianBanks`. Staff can check the account holder before saving with `resolveNigerianBankAccount`.
2. Linking checks the saved account with the key for the school's selected Paystack mode. If no mode is set, linking uses test mode. It never falls back to the other key.
3. Linking reuses the selected mode's subaccount if the destination has not changed. For a new destination it creates a code for that mode, clears any opposite-mode code on the local bank record, and leaves previously issued Paystack subaccounts untouched. The bank destination is shared across modes. Switch modes and link again to set up the other code for the new destination.
4. The audited `linkBankAccountPaystackSubaccount` action requires `CONFIRM`. Activation rechecks the bank version and account number, the school, and its selected Paystack mode. Linking does not change the school's commercial routing mode.

## Rollout requirements

- Release the updated Convex backend before the Portal client that sends the full quote. Existing Mode A clients that omit both the quote and custom amount can still pay the full balance. Mode B and any explicit amount require the full quote. The server checks every supplied quote before contacting Paystack.
- Tabs from the earlier split-billing build that send `expectedGrossAmountKobo` must refresh to the new Portal build. The checkout action does not accept that field. A gross total alone cannot confirm how the payment is split.
- Copied-data Preview and production promotion require a separate index rollout. Stage `settlementLedgers.by_school_and_period` without enabling any dependent read or write paths, including the first period-aggregate write. Confirm backfill and activate the index before enabling those paths.

## Deployment Environment Variables

Configure on the Convex deployment for Mode B split billing & direct Melo checkouts:

- `MELO_PAYSTACK_TEST_SECRET_KEY` — Melo master Paystack test secret key (`sk_test_...`)
- `MELO_PAYSTACK_LIVE_SECRET_KEY` — Melo master Paystack live secret key (`sk_live_...`)
- `MELO_PAYSTACK_SETTLEMENT_SYNC_ENABLED=true` enables the daily Live settlement check. Leave it unset until authorized for the exact deployment; it does not control manual Platform previews or syncs.
- `MELO_ADMIN_PAYMENT_RETURN_ORIGIN` — The exact approved School Admin origin (scheme, host and optional port, no path or trailing slash). The reviewed checkout returns only to `/billing/subscription` on that origin. It fails before calling Paystack if the origin is unset or does not match. Configure it only on an explicitly approved deployment.

The full-balance School Admin checkout sends the amount in kobo, period key, and Test/Live mode reviewed by the operator. The action checks all three before contacting Paystack and binds the attempt to that context. Older callers retain the legacy amount-only contract; it does not bind mode or period. Returning from checkout does not prove payment. School Admin checks that the exact Paystack reference belongs to the current school before saving it in the tab. The statement reads that payment and the balance together, even after the payment falls out of recent history. A Paystack status alone does not clear a pending attempt. An uncertain launch blocks another attempt in that tab; staff can check a recorded pending reference, but should contact Support if the original launch is still unconfirmed. This does not guarantee recovery for a reference Melo never saved or across tabs or devices. Before release, confirm each enabled master Paystack mode initializes charges in NGN; the existing adapter uses the merchant’s default currency.

## Key Surfaces

- **Platform (`/commercial`):** School balances, Prices, contracts & invoices, and Usage & limits. Recent balances show active schools among the newest 50 school records. There is no combined figure because periods and payment modes can differ. Select a school to see how its balance was calculated, review Live direct payments, or open School settings. To record a received transfer, enter the verified amount and reference and review the Live school and period before confirming. An unavailable balance does not mean ₦0. Reversing a recorded credit does not send a refund. Contract invoices are issued unpaid and do not reconcile automatically with split or direct payment credits. Provider costs are separate from receipts and usage allowances.
- **School Admin (`/billing`, `/billing/subscription`, `/billing/settlements`):** Billing Overview links to **Melo subscription**, the school's own balance to Melo. The statement shows its billing period, NGN, and actual Test or Live mode. Staff may read it with Finance reports access; checkout keeps the existing school-admin check. A bank-transfer receipt goes to Melo Support through the school's usual channel. There is no receipt inbox, and sending proof does not credit the balance. Bank and subaccount linking and Mode B payout status remain in Billing Settings. Settlements still shows the itemized ledger.
- **Parent Portal & Admissions:** `PortalInvoiceCheckoutCard.tsx` (full/custom partial input, live 2-line breakdown with `(i)` popover, itemized receipts) and `AdmissionsApply.tsx` (split breakdown on Mode B attempts).

### Admin subscription records browser acceptance (#294)

- In isolated QA, open **Melo subscription** as authorized Finance staff and as a proprietor. Check desktop and phone layouts in light and dark mode, keyboard access to disclosures and the request form, and access denial for a user without Finance reports access.
- Check current, upcoming and earlier plan terms against their recorded rates, including a trial, the last included date, rate bands and custom terms. Compare the original invoice, signed adjustments and adjusted amount with the separate balance above. Verify that truncated records do not show incomplete adjusted amounts or group totals, and that available group totals remain separated by currency.
- Verify only a proprietor with request access sees the form. Check the published plan version, matching billing frequency, future UTC date, reason and `REQUEST` validation. With separately authorized synthetic writes, submit and reload to check the request is recorded without changing the current plan. Check that automatic payments remain unavailable and the connection is not verified. Do not initialize checkout or enable payments.

### Platform Commercial browser acceptance

Platform is not in the standard QA cohort. Before booking an isolated run, confirm a Platform origin and synthetic operator and non-operator accounts, the exact backend target, and permission to write only to named synthetic records. Do not initialize Paystack, change routing or provider settings, send mail, or use real or copied production data.

- On desktop and at 360 and 390 CSS pixels, open Commercial and Services from the labeled navigation. Check the Services body is unchanged and that a non-operator cannot open it. Use keyboard navigation, Escape and focus return in the menus and dialogs. Selecting a school from either the chooser or the recent list should move focus to that school's heading. On a phone, open the keyboard and check that all confirmation fields and buttons remain reachable.
- Open mixed Test and Live schools with distinct periods, including a zero balance and an unavailable balance. Check recent-list coverage, school choice and loaded search, breakdown, school settings disclosure, and direct payment history. Start a transfer from a Test row: the amount stays blank, and the Live preview controls the reviewed period. Check that no active period blocks recording, while a reviewed period with an unavailable balance can still be confirmed. When the preview changes and returns to the original values, check that confirmation stays blank. Check loading, conflicting references, and cancellation. If isolated synthetic writes are approved, record and reverse a synthetic transfer credit; verify the toast arrives after confirmation and the history and balance survive reload. Check that an open reversal keeps the clicked transfer and its period if the active period changes. A reversal does not refund a bank transfer.
- Review a legacy subscription, a pinned contract and its issued invoice states. If synthetic invoice writes are approved, issue one unpaid invoice and reload. Check that the invoice has no linked payment credit. Review the latest cost evidence and a school with no evidence, independently of storage and usage limits.
- For the independent 90% mockup comparison, check desktop navigation against the approved collapse around 720 px (the implementation collapses below 1280 px). Compare confirmed-action toast descriptions and the recorded and reversed entries in payment history with the approved frames. Record each difference in the rendered review; local component tests do not establish the visual match.
- Before any hosted capture, agree on the PR number and full head SHA, match a clean checkout to that head, and confirm the evidence reviewer and publisher have the access needed for the planned upload. Capture named desktop/phone PNGs and a post-auth GIF from that head. Review and retain the files in the run folder; stage only sanitized synthetic files under `.qa/runs/<run-id>/approved/`. Dry-run `pnpm qa:evidence --run <run-id> --pr <number> --head <full-sha> --image <file> --gif <file>` before requesting publication. If the head changes, capture again. See [the evidence workflow](../testing/AgentQa.md#public-screenshots-and-gifs-for-github-prs).
