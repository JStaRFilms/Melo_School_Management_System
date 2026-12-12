# Billing & Invoices

[First Bell design](https://doop.design/c/yDCUiwC-AF?page=6UOvEFOiap) · [Desktop reference](https://doop.design/c/yDCUiwC-AF/proto?frame=sgFSPiiDEg) · [Phone reference](https://doop.design/c/yDCUiwC-AF/proto?frame=Rby3QFo5YV)

**Billing & Invoices** (`/billing`) opens on Payments. Open a payment, check how much was applied, and follow it to the invoice. The invoice shows the current balance and any actions available to the signed-in staff member. Inspectors open on the right on desktop and fill the screen on phones. **Collections** (`/billing/collections`) remains a separate read-only view by term, class and student.

## Data and access

- The existing `getBillingDashboard` query supplies invoice, payment, fee plan and settings records. Search within Billing matches the loaded payment reference, invoice number or learner; it does not change global search. Overview groups issued-invoice totals by currency.
- In Record payment, staff can enter the cash receipt or bank transfer reference, or generate a Melo reference in an empty field. Generating a reference only fills the draft. It does not record a payment or provide proof of payment. Manual recording uses `recordManualPayment` and confirms the applied amount and balance from the response. If recording is not confirmed, the form keeps the submitted reference so staff can check Payments first. Payment links use `initializeOnlinePayment`; creating or copying a link does not change the invoice balance.
- Staff with Finance report access can inspect records without write access. Existing server checks and limits on manual entry, links, fee plans, whole-class issuance, settings and bank accounts still apply. No schema, ledger writer or action permission changed. Whole-class issuance uses the existing operation and is not a new preview or approval flow.
- `/billing/settlements` shows up to 100 records under its separate permission. A payment confirmation, an amount applied to an invoice, a settlement ledger status and verified clearing evidence are different facts. This page provides no reconciliation or payout actions.
- The statement preview uses issued invoices in the selected invoice's currency and payments applied to those invoices. Printing still opens the existing white-paper invoice or statement layout. Collections uses the existing read path, with a unique invoiced-student count per class and the original invoice subtotal in the student inspector.

## Invoice reductions

Staff with reduction request access can open **Reduce invoice** on an unpaid issued invoice. Fixed and percentage waivers or student discounts need a reason. For percentages, the server shows the eligible school fees remaining and excludes checkout fees. It can calculate a mixed invoice while the selected balance is provable. If payments or earlier reductions make that balance uncertain, use an independently valid fixed reduction instead. Sending a request does not change the balance or record a payment. **My requests** shows only requests from the signed-in staff member at the current school.

Staff with approval access can open **Approvals** or follow a Home notification. Another person must decide the request. A changed invoice or reviewed rule requires a new request. An authorized proprietor can enable direct apply in Billing Settings by saving a positive per-reduction NGN cap. Direct apply starts off, and a reduction above the cap still needs independent approval. The ledger checks the cap and review version when it posts. A correction adds a reversal; it does not edit the original reduction or any receipt. Admin and Portal read the same invoice balance.

The local per-invoice sibling API uses the student's school household link, counts actively enrolled children up to the 5+ tier, and selects the highest qualifying school rate. Policies are versioned and effective-dated. A posted sibling discount cannot be applied to that invoice again, including after reversal. The sibling setup and combined-family review are separate from the fixed and percentage Admin flow in this checkpoint.

## Browser acceptance

Use the isolated Admin QA site with synthetic billing fixtures. Do not write to copied-data Preview or a live merchant to test this UI.

1. Start at `/billing` as a staff member who can view reports. Search an existing reference, open the payment, follow it to the invoice, then review the balance and statement. Check that the view-only account never sees legacy payment or settings actions.
2. Repeat as an authorized test administrator. Open Record payment from the Payment desk and from Invoice details. On desktop and phone, check that **Generate reference** fills an empty draft without recording a payment and cannot replace a typed reference. Use the keyboard to generate a reference and switch back to entering the actual reference. Confirm that Create payment link does not show these controls.
3. For submit checks, use an approved synthetic invoice and TEST-mode payment setup. Compare a confirmed manual recording with the invoice and then Collections. On an unconfirmed response, verify that the exact submitted reference stays visible, the form cannot generate another, and the UI directs staff to check Payments. Confirm that creating and copying a link leaves the invoice balance unchanged.
4. Check Overview, active and archived fee plans, and the whole-class invoice form up to Cancel. Verify Settings and bank-account reads with the right permissions. Open a settlement record that has no clearing evidence and confirm no payout or date is inferred.
5. Using an approved synthetic invoice and two staff accounts, request a fixed waiver and verify the balance stays the same. Open the request from Approvals or Home. Check that the requester cannot decide it, unrelated staff cannot open it, and an invoice changed since the request cannot be approved. Approve a current request and compare the Admin and Portal balances and original receipt.
6. Check light and dark on desktop and phone, including Escape and focus return, no clipped columns or horizontal scrolling, and the full-screen inspector. Follow the [Collections acceptance recipe](AdminCollections.md#browser-acceptance) for term changes, class counts, student balances and empty states.
