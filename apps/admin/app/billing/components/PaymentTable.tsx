import { StatusBadge, WorkspaceRecordCell, WorkspaceRecordList } from "@school/ui";
import { formatMoney } from "../utils";
import type { PaymentSortKey, SortDirection } from "../types";
import { applicationBadge, billingTime, paymentBadge, paymentChannel, type InvoiceRow, type PaymentRow } from "./BillingRecordDetails";
import { BillingSort } from "./BillingRecordList";

const options = [["date", "Received"], ["reference", "Reference"], ["recipient", "Learner"], ["identifier", "Invoice"], ["settlement", "Amount"]] as const;

export function PaymentTable({ payments, invoices, sortKey, sortDirection, onSortChange, onSelect, searching }: {
  payments: PaymentRow[]; invoices: Map<string, InvoiceRow>; sortKey: PaymentSortKey; sortDirection: SortDirection;
  onSortChange: (key: PaymentSortKey) => void; onSelect: (id: string) => void; searching: boolean;
}) {
  return <WorkspaceRecordList title="Recent payments" description="Manual and online payment records"
    action={<BillingSort options={options} sortKey={sortKey} direction={sortDirection} onChange={onSortChange} />}
    columns={["Reference", "Learner / invoice", "Amount", "Payment status", "Invoice application", "Received (WAT)", ""]}
    empty={searching ? "No payments match your search." : "No payment records yet."}
    note="Applied means money went toward an invoice. It does not confirm that funds reached the bank."
    rows={payments.map(({ payment, invoiceNumber, studentName }) => {
      const currency = invoices.get(payment.invoiceId)?.invoice.currency;
      return { id: payment._id, onSelect: () => onSelect(payment._id), cells: [
        <WorkspaceRecordCell key="reference" value={payment.reference} detail={paymentChannel(payment)} />,
        <WorkspaceRecordCell key="learner" value={studentName} detail={invoiceNumber} />,
        <WorkspaceRecordCell key="amount" value={currency ? formatMoney(payment.amountReceived, currency) : `${payment.amountReceived.toLocaleString("en-NG")} (currency unavailable)`} />,
        <StatusBadge key="payment-status" {...paymentBadge(payment)} className="max-w-full !whitespace-normal !rounded-md !px-1.5 !text-[10px] !font-extrabold !leading-4" />,
        <StatusBadge key="application" {...applicationBadge(payment)} className="max-w-full !whitespace-normal !rounded-md !px-1.5 !text-[10px] !font-extrabold !leading-4" />,
        <span key="received" className="text-[11px] text-ui-fg-muted">{billingTime(payment.receivedAt)}</span>,
      ] };
    })} />;
}
