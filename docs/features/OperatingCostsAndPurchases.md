# Monthly operating costs and purchases

In Admin Operations, Monthly Operating Costs shows a selected month’s recorded expenses and current active enrollment for the selected school. Convex calculates cost per student from the monthly total and that enrollment count, not a historical headcount for the selected month. The Staff, Facilities and Other totals include only costs the viewer can see. Payroll is excluded unless the viewer has a payroll capability; individual payroll entries are not shown on this page. A void adds an offsetting entry and leaves the original intact.

Support staff use the separate `/ops` purchase log. An Ops-only sign-in opens that workspace, with no Admin links or sidebar. The form takes a receipt note or reference, not a file upload. Admin’s Purchase Review queue shows pending purchases. The person who logged a purchase cannot review it. Approval records a decision; it does not pay the supplier or add an operating expense.

## Access and data flow

All three routes require an active, permission-managed school membership and the Operating Costs and Inventory module. The monthly summary requires `finance.reports.view`; adding or voiding expenses also requires `finance.operating_expenses.manage`. The purchase log requires `ops.inventory.manage`, and the review queue requires `finance.procurement.review`. Convex checks school scope and permissions on every read and write.

Each form sends the entered details to a read-only server preview, shows the result, and waits for confirmation. The write uses the same details and an idempotency key that remains stable for retries from that confirmation screen. Amounts are sent in integer kobo. Existing Convex functions write to `operatingExpenseEntries` and `opsProcurementLogs` and record confirmed changes in `auditEvents`. No schema or billing changes are needed.

## Browser acceptance

Use isolated synthetic data with an active student cohort, expenses with and without visible payroll, an Ops-only account and a separate reviewer. Run on phone and desktop.

1. Change months. Check totals, the expense breakdown and the cost per active student, including empty months and payroll exclusion. Add an expense and void it with a reason. Reload and verify the adjusted totals and both entries.
2. Sign in as Ops-only staff. Confirm the purchase log opens without Admin navigation. Submit a purchase with a fractional naira unit price and a receipt reference. Reload and verify the pending record and amount.
3. Approve one purchase and reject another with reasons. Verify that pending entries leave the queue and that the purchase log shows the recorded outcomes. Check that the submitter cannot review their own purchase.
