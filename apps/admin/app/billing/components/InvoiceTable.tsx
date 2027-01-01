import { StatusBadge, WorkspaceRecordCell, WorkspaceRecordList } from "@school/ui";
import type { InvoiceSortKey, SortDirection } from "../types";
import { formatMoney } from "../utils";
import { billingDate, invoiceBadge, type InvoiceRow } from "./BillingRecordDetails";
import { BillingSort } from "./BillingRecordList";

const options = [["date", "Issued"], ["reference", "Invoice"], ["recipient", "Learner"], ["amount", "Net billed"], ["status", "Status"]] as const;
const badgeClass = "max-w-full !whitespace-normal !rounded-md !text-[11px] !leading-4";

export function InvoiceTable({ invoices, sortKey, sortDirection, onSortChange, onViewInvoice, searching }: {
  invoices: InvoiceRow[]; sortKey: InvoiceSortKey; sortDirection: SortDirection;
  onSortChange: (key: InvoiceSortKey) => void; onViewInvoice: (id: string) => void; searching: boolean;
}) {
  return <WorkspaceRecordList title="Recent invoices"
    action={<BillingSort options={options} sortKey={sortKey} direction={sortDirection} onChange={onSortChange} />}
    columns={["Invoice", "Learner", "Net billed", "Invoice status", "Outstanding", "Due date", ""]}
    empty={searching ? "No invoices match your search." : "No invoices yet."}
    rows={invoices.map(({ invoice, studentName, className, termName, sessionName }) => {
      const badge = invoiceBadge(invoice);
      const outstanding = formatMoney(invoice.balanceDue, invoice.currency);
      return { id: invoice._id, onSelect: () => onViewInvoice(invoice._id), cells: [
        <WorkspaceRecordCell key="invoice" value={invoice.invoiceNumber} detail={`${termName} · ${sessionName}`} />,
        <WorkspaceRecordCell key="learner" value={studentName} detail={className} />,
        <WorkspaceRecordCell key="billed" value={formatMoney(invoice.totalAmount, invoice.currency)} />,
        <span key="status" className="hidden min-[860px]:inline">
          <StatusBadge {...badge} className={badgeClass} />
        </span>,
        <span key="outstanding">
          <span className="hidden min-[860px]:inline"><WorkspaceRecordCell value={outstanding} /></span>
          <span className="min-[860px]:hidden">
            <StatusBadge {...badge} label={invoice.balanceDue > 0 ? `${badge.label} · ${outstanding} due` : badge.label} className={badgeClass} />
          </span>
        </span>,
        <span key="due" className="text-[11px] text-ui-fg-muted">Due {billingDate(invoice.dueDate)}</span>,
      ] };
    })} />;
}
