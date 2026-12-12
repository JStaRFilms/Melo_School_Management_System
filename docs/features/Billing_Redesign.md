# Billing & Invoices

[First Bell design](https://doop.design/c/yDCUiwC-AF?page=6UOvEFOiap) · [Desktop reference](https://doop.design/c/yDCUiwC-AF/proto?frame=sgFSPiiDEg) · [Phone reference](https://doop.design/c/yDCUiwC-AF/proto?frame=Rby3QFo5YV)

**Billing & Invoices** (`/billing`) opens on Payments. Open a payment, check how much was applied, and follow it to the invoice. The invoice shows the current balance and any actions available to the signed-in staff member. Inspectors open on the right on desktop and fill the screen on phones. **Collections** (`/billing/collections`) remains a separate read-only view by term, class and student.

## Data and access

- The existing `getBillingDashboard` query supplies invoice, payment, fee plan and settings records. Search within Billing matches the loaded payment reference, invoice number or learner; it does not change global search. Overview groups issued-invoice totals by currency.
- In Record payment, staff can enter the cash receipt or bank transfer reference, or generate a Melo reference in an empty field. Generating a reference only fills the draft. It does not record a payment or provide proof of payment. Manual recording uses `recordManualPayment` and confirms the applied amount and balance from the response. If recording is not confirmed, the form keeps the submitted reference so staff can check Payments first. Payment links use `initializeOnlinePayment`; creating or copying a link does not change the invoice balance.
- Staff with Finance report access can inspect records without write access. Existing server checks and limits on manual entry, links, fee plans, whole-class issuance, settings and bank accounts still apply. No schema, ledger writer or action permission changed. Whole-class issuance uses the existing operation and is not a new preview or approval flow.
- `/billing/settlements` shows up to 100 records under its separate permission. A payment confirmation, an amount applied to an invoice, a settlement ledger status and verified clearing evidence are different facts. This page provides no reconciliation or payout actions.
- The statement preview uses issued invoices in the selected invoice's currency and payments applied to those invoices. Printing still opens the existing white-paper invoice or statement layout. Collections uses the existing read path, with a unique invoiced-student count per class and the original invoice subtotal in the student inspector.

## Fixed invoice waivers

Staff with waiver request access can open **Reduce invoice** on an unpaid issued invoice. Review shows the fixed amount, the reason, and the balance if approved. The server requires the reviewed invoice version and stores it with the request. Sending a request does not change the invoice or create a payment.

Staff with waiver approval access can open **Approvals** or follow a Home notification. Another person must approve or reject the request. If the invoice has changed, it cannot be approved. The ledger posts the approved waiver and updates the invoice in the same transaction. Admin and Portal read that invoice balance; existing receipts stay unchanged.

## Browser acceptance

Use the isolated Admin QA site with synthetic billing fixtures. Do not write to copied-data Preview or a live merchant to test this UI.

1. Start at `/billing` as a staff member who can view reports. Search an existing reference, open the payment, follow it to the invoice, then review the balance and statement. Check that the view-only account never sees legacy payment or settings actions.
2. Repeat as an authorized test administrator. Open Record payment from the Payment desk and from Invoice details. On desktop and phone, check that **Generate reference** fills an empty draft without recording a payment and cannot replace a typed reference. Use the keyboard to generate a reference and switch back to entering the actual reference. Confirm that Create payment link does not show these controls.
3. For submit checks, use an approved synthetic invoice and TEST-mode payment setup. Compare a confirmed manual recording with the invoice and then Collections. On an unconfirmed response, verify that the exact submitted reference stays visible, the form cannot generate another, and the UI directs staff to check Payments. Confirm that creating and copying a link leaves the invoice balance unchanged.
4. Check Overview, active and archived fee plans, and the whole-class invoice form up to Cancel. Verify Settings and bank-account reads with the right permissions. Open a settlement record that has no clearing evidence and confirm no payout or date is inferred.
5. Using an approved synthetic invoice and two staff accounts, request a fixed waiver and verify the balance stays the same. Open the request from Approvals or Home. Check that the requester cannot decide it, unrelated staff cannot open it, and an invoice changed since the request cannot be approved. Approve a current request and compare the Admin and Portal balances and original receipt.
6. Check light and dark on desktop and phone, including Escape and focus return, no clipped columns or horizontal scrolling, and the full-screen inspector. Follow the [Collections acceptance recipe](AdminCollections.md#browser-acceptance) for term changes, class counts, student balances and empty states.
