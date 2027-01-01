import type { FunctionArgs, FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";

export const billingRuns = api.functions.billingRuns;
export type Bill = FunctionArgs<typeof billingRuns.previewBillingRun>;
export type BillPreview = FunctionReturnType<typeof billingRuns.previewBillingRun>;
export type BillRun = FunctionReturnType<typeof billingRuns.getBillingRun>;
export type SaveReview = FunctionArgs<typeof billingRuns.saveBillingRunReview>;
export type Recipient = FunctionReturnType<typeof api.functions.billingClassBills.listAdHocBillRecipients>["page"][number];
export type TransferAccount = FunctionReturnType<typeof api.functions.academic.bankAccounts.listBankAccounts>[number];
export type BillClass = { classId: Id<"classes">; name: string };
export type BillPeriod = Pick<Bill, "schoolId" | "sessionId" | "termId"> & { sessionName: string; termName: string };
export type BillDraft = Omit<Bill, keyof BillPeriod>;
export type Selection = Map<BillClass["classId"], Recipient[]>;

// Mirror the server limits without importing its implementation into the client.
export const MAX_BILL_RECIPIENTS = 200;
export const MAX_BILL_CLASSES = 10;

export function matchesReview(bill: Bill, preview: BillPreview) {
  const amount = bill.lineItems.reduce((sum, item) => sum + item.amountMinor, 0);
  const count = bill.classes.reduce((sum, group) => sum + group.studentIds.length, 0);
  return preview.conflictCount === 0 && preview.count === count && preview.amountMinor === amount && preview.totalMinor === count * amount &&
    preview.classes.length === bill.classes.length && bill.classes.every(group => {
      const checked = preview.classes.find(row => row.classId === group.classId);
      if (!checked || checked.rows.length !== group.studentIds.length) return false;
      const ids = new Set(checked.rows.map(row => row.studentId));
      return ids.size === group.studentIds.length && group.studentIds.every(id => ids.has(id)) && checked.rows.every(row => !row.conflict);
    });
}

export function runStatus(run: Pick<BillRun, "state" | "blocked">) {
  switch (run.state) {
    case "review": return "Awaiting confirmation";
    case "ready": return "Paused";
    case "stopped": return "Stopped";
    case "finished": return run.blocked ? "Finished with blocked bills" : "Complete";
  }
}

export function blockedReason(reason: Extract<BillRun["classes"][number]["rows"][number]["outcome"], { status: "blocked" }>["reason"]) {
  switch (reason) {
    case "enrollment_changed": return "No longer enrolled in the reviewed class for this session.";
    case "class_unavailable": return "The reviewed class is no longer available.";
    case "destination_changed": return "The reviewed bank account is no longer available or has changed.";
    case "period_changed": return "The reviewed session or term is no longer available or has changed.";
  }
}
