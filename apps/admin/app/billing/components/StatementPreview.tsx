import { WorkspaceDetail, WorkspaceDialog, workspaceControlClass, workspacePrimaryClass } from "@school/ui";
import { formatMoney } from "../utils";
import { billingDate, type InvoiceRow, type PaymentRow } from "./BillingRecordDetails";

export function StatementPreview({ invoice, invoices, payments, loading, onPrint, onClose }: {
  invoice: InvoiceRow; invoices: InvoiceRow[]; payments: PaymentRow[]; loading: boolean; onPrint: () => void; onClose: () => void;
}) {
  const { currency } = invoice.invoice;
  const activity = [
    ...invoices.map(({ invoice: entry }) => ({ at: entry.issuedAt, description: `${entry.invoiceNumber}, net billed`, amount: entry.totalAmount })),
    ...payments.map(({ payment }) => ({ at: payment.receivedAt, description: `${payment.reference} applied`, amount: -payment.amountApplied })),
  ].sort((a, b) => a.at - b.at);
  return <WorkspaceDialog title="Statement of account" description={`${currency} · Issued invoices and applied payments`} placement="right" wide onClose={onClose}>
    {loading ? <p role="status" className="text-sm text-ui-fg-muted">Loading the statement…</p> : <div className="grid gap-3">
      <WorkspaceDetail title={invoice.studentName} rows={[["Class", invoice.className], ["Outstanding balance", formatMoney(invoices.reduce((sum, row) => sum + row.invoice.balanceDue, 0), currency)]]} />
      <WorkspaceDetail title="Account activity" rows={activity.map(entry => [`${billingDate(entry.at)} · ${entry.description}`, formatMoney(entry.amount, currency)])}>
        {!activity.length && <p className="text-xs text-ui-fg-muted">No issued invoices in {currency}.</p>}
      </WorkspaceDetail>
      <div className="flex flex-wrap gap-2"><button type="button" className={workspacePrimaryClass} onClick={onPrint}>Print / Save PDF</button><button type="button" className={workspaceControlClass} onClick={onClose}>Back to invoice</button></div>
    </div>}
  </WorkspaceDialog>;
}
