import { StatusBadge, WorkspaceRecordCell, WorkspaceRecordList } from "@school/ui";
import { formatMoney } from "../utils";
import type { PaymentSortKey, SortDirection } from "../types";
import { applicationBadge, billingTime, paymentBadge, paymentChannel, scopedApplicationBadge, scopedPaymentAmount, type InvoiceRow, type DisplayPaymentRow } from "./BillingRecordDetails";
import { BillingSort } from "./BillingRecordList";

const options = [["date", "Received"], ["reference", "Reference"], ["recipient", "Learner"], ["identifier", "Invoice"], ["settlement", "Amount"]] as const;

export function PaymentTable({ payments, invoices, sortKey, sortDirection, onSortChange, onSelect, searching, scoped = false, loading = false, hasOlderPayments = false }: {
  payments: DisplayPaymentRow[]; invoices: Map<string, InvoiceRow>; sortKey: PaymentSortKey; sortDirection: SortDirection;
  onSortChange: (key: PaymentSortKey) => void; onSelect: (id: string) => void; searching: boolean; scoped?: boolean; loading?: boolean; hasOlderPayments?: boolean;
}) {
  return <WorkspaceRecordList title="Recent payments" description={scoped ? "Manual and online payments applied to this class and term" : "Manual and online payment records"}
    action={<BillingSort options={options} sortKey={sortKey} direction={sortDirection} onChange={onSortChange} />}
    columns={["Reference", "Learner / invoice", scoped ? "Applied here" : "Amount", "Payment status", "Invoice application", "Received (WAT)", ""]}
    empty={loading ? "Checking payments…" : hasOlderPayments ? "No matching payments in the records checked so far." : searching ? "No payments match your search." : "No payment records yet."}
    note="Applied means money went toward an invoice. It does not confirm that funds reached the bank."
    rows={payments.map(row => {
      const { payment, invoiceNumber, studentName } = row;
      const currency = "invoiceId" in payment ? invoices.get(payment.invoiceId)?.invoice.currency : undefined;
      const amount = "scopedAllocations" in row ? scopedPaymentAmount(row) : currency ? formatMoney(row.payment.amountReceived, currency) : `${row.payment.amountReceived.toLocaleString("en-NG")} (currency unavailable)`;
      const application = "scopedAllocations" in row ? scopedApplicationBadge(row) : applicationBadge(row.payment);
      return { id: payment._id, onSelect: () => onSelect(payment._id), cells: [
        <WorkspaceRecordCell key="reference" value={payment.reference} detail={paymentChannel(payment)} />,
        <WorkspaceRecordCell key="learner" value={studentName} detail={invoiceNumber} />,
        <WorkspaceRecordCell key="amount" value={amount} />,
        <StatusBadge key="payment-status" {...paymentBadge(payment)} className="max-w-full !whitespace-normal !rounded-md !px-1.5 !text-[10px] !font-extrabold !leading-4" />,
        <StatusBadge key="application" {...application} className="max-w-full !whitespace-normal !rounded-md !px-1.5 !text-[10px] !font-extrabold !leading-4" />,
        <span key="received" className="text-[11px] text-ui-fg-muted">{billingTime(payment.receivedAt)}</span>,
      ] };
    })} />;
}
