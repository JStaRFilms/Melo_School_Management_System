# Billing & Invoices

[First Bell design](https://doop.design/c/yDCUiwC-AF?page=6UOvEFOiap) · [Desktop reference](https://doop.design/c/yDCUiwC-AF/proto?frame=sgFSPiiDEg) · [Phone reference](https://doop.design/c/yDCUiwC-AF/proto?frame=Rby3QFo5YV)

**Billing & Invoices** (`/billing`) opens on Payments. Open a payment, check how much was applied, and follow it to the invoice. The invoice shows the current balance and any actions available to the signed-in staff member. Inspectors open on the right on desktop and fill the screen on phones. **Collections** (`/billing/collections`) remains a separate read-only view by term, class and student.

## Data and access

- The existing `getBillingDashboard` query supplies invoice, payment, fee plan and settings records. Search within Billing matches the loaded payment reference, invoice number or learner; it does not change global search. Overview groups issued-invoice totals by currency.
- Manual recording uses `recordManualPayment`. The screen confirms the applied amount and balance from the response. If recording is not confirmed, it keeps the original reference so staff can check Payments first. Payment links use `initializeOnlinePayment`; creating or copying a link does not change the invoice balance.
- Staff with Finance report access can inspect records without write access. Existing server checks and limits on manual entry, links, fee plans, whole-class issuance, settings and bank accounts still apply. No schema, ledger writer or action permission changed. Whole-class issuance uses the existing operation and is not a new preview or approval flow.
- `/billing/settlements` shows up to 100 records under its separate permission. A payment confirmation, an amount applied to an invoice, a settlement ledger status and verified clearing evidence are different facts. This page provides no reconciliation or payout actions.
- The statement preview uses issued invoices in the selected invoice's currency and payments applied to those invoices. Printing still opens the existing white-paper invoice or statement layout. Collections uses the existing read path, with a unique invoiced-student count per class and the original invoice subtotal in the student inspector.

## Browser acceptance

Use the isolated Admin QA site with synthetic billing fixtures. Do not write to copied-data Preview or a live merchant to test this UI.

1. Start at `/billing` as a staff member who can view reports. Search an existing reference, open the payment, follow it to the invoice, then review the balance and statement. Check that the view-only account never sees legacy payment or settings actions.
2. Repeat as an authorized test administrator. For action checks, use an approved synthetic invoice and TEST-mode payment setup. Compare a confirmed manual recording with the invoice and then Collections. On an unconfirmed response, verify the original reference remains visible and the UI directs staff to check Payments. Confirm that creating and copying a link leaves the invoice balance unchanged.
3. Check Overview, active and archived fee plans, and the whole-class invoice form up to Cancel. Verify Settings and bank-account reads with the right permissions. Open a settlement record that has no clearing evidence and confirm no payout or date is inferred.
4. Check light and dark on desktop and phone, including Escape and focus return, no clipped columns or horizontal scrolling, and the full-screen inspector. Follow the [Collections acceptance recipe](AdminCollections.md#browser-acceptance) for term changes, class counts, student balances and empty states.
