import { StatusBadge, WorkspaceRecordCell, WorkspaceRecordList } from "@school/ui";
import type { InvoiceSortKey, SortDirection } from "../types";
import { formatMoney } from "../utils";
import { billingDate, invoiceBadge, type InvoiceRow } from "./BillingRecordDetails";
import { BillingSort } from "./BillingRecordList";

const options = [["date", "Issued"], ["reference", "Invoice"], ["recipient", "Learner"], ["amount", "Net billed"], ["status", "Status"]] as const;

export function InvoiceTable({ invoices, sortKey, sortDirection, onSortChange, onViewInvoice, searching }: {
  invoices: InvoiceRow[]; sortKey: InvoiceSortKey; sortDirection: SortDirection;
  onSortChange: (key: InvoiceSortKey) => void; onViewInvoice: (id: string) => void; searching: boolean;
}) {
  return <WorkspaceRecordList title="Recent invoices" description="Invoices and their outstanding balances"
    action={<BillingSort options={options} sortKey={sortKey} direction={sortDirection} onChange={onSortChange} />}
    columns={["Invoice", "Learner", "Net billed", "Invoice status", "Outstanding", "Due date", ""]}
    empty={searching ? "No invoices match your search." : "No invoices yet."}
    rows={invoices.map(({ invoice, studentName, className, termName, sessionName }) => ({
      id: invoice._id, onSelect: () => onViewInvoice(invoice._id), cells: [
        <WorkspaceRecordCell key="invoice" value={invoice.invoiceNumber} detail={`${termName} · ${sessionName}`} />,
        <WorkspaceRecordCell key="learner" value={studentName} detail={className} />,
        <WorkspaceRecordCell key="billed" value={formatMoney(invoice.totalAmount, invoice.currency)} />,
        <StatusBadge key="status" {...invoiceBadge(invoice)} className="max-w-full !whitespace-normal !rounded-md !text-[10px] !leading-4" />,
        <WorkspaceRecordCell key="outstanding" value={`${formatMoney(invoice.balanceDue, invoice.currency)} due`} />,
        <span key="due" className="text-[11px] text-ui-fg-muted">Due {billingDate(invoice.dueDate)}</span>,
      ],
    }))} />;
}
