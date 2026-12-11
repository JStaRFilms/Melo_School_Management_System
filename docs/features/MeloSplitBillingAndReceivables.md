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
- **`platformSchoolPayments`**: Direct School → Melo payments (`melo_` Paystack checkouts with zero split, plus Platform-cleared bank transfers).
- **Snapshot extensions**: `billingPaymentAttempts`, `billingPayments`, `admissionsPurchaseAttempts`, `schoolBankAccounts`, and `settlementLedgers` carry optional split breakdowns, subaccount codes, and estimated vs. actual Paystack fees (`actualPaystackFeeKobo`, `feeVarianceKobo`).
- **Refund accounting**: `settlementLedgers.refundedGrossKobo` tracks the verified total. Each immutable `ledgerEntries` payment refund links back to the original payment and records the cumulative school share in kobo. The invoice update and refund posting happen in one Convex transaction.

## Webhooks, Concurrency & Refunds

- **Webhook routing (`packages/convex/functions/billingWebhooks.ts` & `paymentDispatch.ts`):** References resolve to `billing`, `admissions`, or `melo_saas` along with their snapshotted `routingMode`. `mode_b_split` and `melo_` references verify HMAC-SHA512 using `MELO_PAYSTACK_TEST_SECRET_KEY` / `MELO_PAYSTACK_LIVE_SECRET_KEY`; `mode_a_direct` keeps using the school's encrypted Paystack secret.
- **Invoice accounting isolation:** Only `schoolAmountKobo` is applied to `studentInvoices`, preventing portal service fees from over-crediting tuition balances.
- **Portal checkout confirmation:** The parent confirms the quoted total, school credit, service fee, and remaining invoice balance. The server checks the quote against current pricing for the same invoice, currency, billing period, and payment mode before starting Paystack checkout. A quote can change even when the total stays the same.
- **Manual matching:** Enable the "Billing" and "Collections and ledger" modules for schools that need staff to match queued transfers. Staff also need the relevant finance permissions.
- **Concurrent double-pay protection:** If two simultaneous checkouts both collect a student's SaaS fee, the excess beyond `targetKobo` is atomically stored in `studentPlatformFeeLedger.overcollectedKobo` and `settlementLedgers.duplicateSaasCreditKobo`, automatically crediting the school's Melo balance.
- **Refunds & disputes:** Verified Paystack refunds and merchant-accepted disputes are recorded against the original settlement. A partial Mode B refund reduces the school payment in proportion to the original school share of the total charge. For Mode A, the refund reduces the school payment by the refunded amount. Unapplied credit is refunded first. Only the remainder reopens the invoice, and the original receipt stays unchanged. A full reversal removes the remaining invoice credit and reverses the related Melo fee credit. A school-specific Mode A webhook can accept a signed refund for an original charge reference before that charge is matched. The refund is applied when the payment is posted. Older Mode A payments with a posted ledger entry but no settlement snapshot use the original ledger entry to apply cumulative refunds. Later provider evidence is kept on the verified gateway event rather than used to update the posted receipt.

## Programmatic Paystack Subaccounts

In `apps/admin/app/billing/components/BankAccountsPanel.tsx`:
1. Fetches Nigerian banks from Paystack (`listNigerianBanks`).
2. Resolves 10-digit NUBAN account holder names live (`resolveNigerianBankAccount`).
3. Reuses existing codes for unchanged bank details. For changed details, it creates new Paystack subaccounts for the configured modes without editing codes already issued. The audited `linkBankAccountPaystackSubaccount` action requires `CONFIRM` and activates the new codes only after the bank record's version check passes.

## Rollout requirements

- Coordinate Portal and Convex releases. The checkout action requires the quote returned by the updated preview query. Older Portal clients must reload before starting a payment.
- Before promoting to copied-data Preview or production, deploy `settlementLedgers.by_school_and_period` as a staged index without the dependent queries. Confirm backfill completion before activating the index and releasing those queries.

## Deployment Environment Variables

Configure on the Convex deployment for Mode B split billing & direct Melo checkouts:

- `MELO_PAYSTACK_TEST_SECRET_KEY` — Melo master Paystack test secret key (`sk_test_...`)
- `MELO_PAYSTACK_LIVE_SECRET_KEY` — Melo master Paystack live secret key (`sk_live_...`)

## Key Surfaces

- **Platform (`/commercial`):** `apps/platform/app/commercial/SplitRoutingAndReceivables.tsx` (routing & pricing controls, school-by-school receivables & margin table, audited manual bank-transfer clearance modal).
- **School Admin (`/billing` Settings, `/billing/subscription`, `/billing/settlements`):** Programmatic bank/subaccount linking, Mode B managed payout status, live term/session SaaS statement with **"Pay Melo Balance"** checkout, and itemized settlement ledger with `(i)` explainer.
- **Parent Portal & Admissions:** `PortalInvoiceCheckoutCard.tsx` (full/custom partial input, live 2-line breakdown with `(i)` popover, itemized receipts) and `AdmissionsApply.tsx` (split breakdown on Mode B attempts).
