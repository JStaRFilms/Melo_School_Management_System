import { usePaginatedQuery } from "convex/react";
import type { FunctionReturnType } from "convex/server";
import { api } from "@school/convex/_generated/api";
import type { Id } from "@school/convex/_generated/dataModel";
import { useDebouncedValue } from "@school/shared";
import type { ClassContextDetails } from "@/ClassWorkspaceContext";

const query = api.functions.billing.listClassBillingPayments;
type Receipt = FunctionReturnType<typeof query>["page"][number];
export type ClassPaymentRow = Omit<ClassContextDetails, "selection"> & {
  payment: Pick<Receipt, "reference" | "gatewayReference" | "provider" | "paymentMethod" | "fundingSource" | "status" | "receivedAt"> & { _id: string };
  studentName: string;
  invoiceNumber: string;
  scopedAllocations: Receipt["allocations"];
};

export function useClassBillingPayments(context: ClassContextDetails | undefined, search: string) {
  const debouncedSearch = useDebouncedValue(search, 250);
  const result = usePaginatedQuery(query, context ? {
    ...context.selection, schoolId: context.selection.schoolId as Id<"schools">, search: debouncedSearch.trim() || undefined,
  } : "skip", { initialNumItems: 30 });
  const rows: ClassPaymentRow[] = context ? result.results.map(receipt => ({
    payment: { _id: receipt.id, reference: receipt.reference, gatewayReference: receipt.gatewayReference,
      provider: receipt.provider, paymentMethod: receipt.paymentMethod, fundingSource: receipt.fundingSource,
      status: receipt.status, receivedAt: receipt.receivedAt },
    className: context.className, sessionName: context.sessionName, termName: context.termName,
    studentName: [...new Set(receipt.allocations.map(item => item.studentName))].join(", "),
    invoiceNumber: receipt.allocations.map(item => item.invoiceNumber).join(", "),
    scopedAllocations: receipt.allocations,
  })) : [];
  return { ...result, rows };
}
