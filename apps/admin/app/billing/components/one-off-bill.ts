import type { FunctionArgs, FunctionReturnType } from "convex/server";
import type { api } from "@school/convex/_generated/api";

type Bills = typeof api.functions.billingClassBills;
export type Bill = FunctionArgs<Bills["previewAdHocClassBill"]>;
export type BillPreview = FunctionReturnType<Bills["previewAdHocClassBill"]>;
export type Recipient = FunctionReturnType<Bills["listAdHocBillRecipients"]>["page"][number];
export type TransferAccount = FunctionReturnType<typeof api.functions.academic.bankAccounts.listBankAccounts>[number];
// Mirrors the finance batch limit; the server also rejects larger requests.
export const MAX_BILL_RECIPIENTS = 50;

export function sameRecipients(expected: Bill["studentIds"], candidate: Bill["studentIds"]) {
  const ids = new Set(candidate);
  return ids.size === candidate.length && ids.size === expected.length && new Set(expected).size === ids.size && expected.every(id => ids.has(id));
}

export function matchesBill(bill: Bill, preview: BillPreview) {
  const amount = bill.lineItems.reduce((sum, item) => sum + item.amountMinor, 0);
  return sameRecipients(bill.studentIds, preview.rows.map(row => row.studentId)) &&
    preview.rows.every(row => row.conflict === null && row.amountMinor === amount) && preview.conflictCount === 0 &&
    preview.count === bill.studentIds.length && preview.amountMinor === amount && preview.totalMinor === preview.count * amount;
}
