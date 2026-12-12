import Link from "next/link";
import { StatusBadge, StudentStatusAvatar, WorkspaceDetail, workspaceControlClass, workspacePrimaryClass, type UiStatusTone } from "@school/ui";
import type { BillingDashboardData } from "../types";
import { paymentMethods } from "../constants";
import { formatBillingMinor, formatMoney } from "../utils";

export type InvoiceRow = BillingDashboardData["invoices"][number];
export type PaymentRow = BillingDashboardData["payments"][number];
type Badge = { label: string; tone?: UiStatusTone; borderStyle?: "solid" | "dashed" | "dotted" };
const warning = { tone: "warning", borderStyle: "dashed" } as const;
const error = { tone: "error", borderStyle: "dotted" } as const;
const dateShort = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const dateFull = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" });
const time = new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Africa/Lagos" });
export const billingDate = (timestamp: number, full = false) => (full ? dateFull : dateShort).format(timestamp);
export const billingTime = (timestamp: number, full = false) => `${billingDate(timestamp, full)} · ${time.format(timestamp)}${full ? " WAT" : ""}`;

export function paymentChannel(payment: PaymentRow["payment"]) {
  const method = paymentMethods.find(option => option.value === payment.paymentMethod)?.label ?? "Payment";
  const provider = payment.provider;
  if (payment.fundingSource === "sponsor") return `${method} · sponsor`;
  return !provider || provider === "manual" ? `${method} · manual` : `${provider === "paystack" ? "Paystack" : provider} · ${method.toLowerCase()}`;
}

export function paymentBadge(payment: PaymentRow["payment"]): Badge {
  switch (payment.status) {
    case "successful":
    case "reconciled": return { label: !payment.provider || payment.provider === "manual" ? "Recorded" : "Confirmed", tone: "success" };
    case "pending": return { label: "Pending", ...warning };
    case "failed": return { label: "Failed", ...error };
    case "reversed": return { label: "Reversed" };
    default: return { label: "Status unavailable" };
  }
}

export function applicationBadge(payment: PaymentRow["payment"]): Badge {
  if (payment.status === "reversed") return { label: "Reversed" };
  if (payment.applicationStatus === "partial") return { label: "Partly applied", ...warning };
  if (payment.applicationStatus === "unapplied" || payment.unappliedAmount > 0) return { label: "Unapplied · review", ...warning };
  if (payment.reconciliationStatus === "flagged") return { label: "Needs review", ...warning };
  return { label: payment.applicationStatus === "applied" ? "Applied" : "Not recorded" };
}

export function invoiceBadge(invoice: InvoiceRow["invoice"]): Badge {
  switch (invoice.status) {
    case "paid": return { label: "Paid", tone: "success" };
    case "partially_paid":
    case "part_paid": return { label: "Part-paid", ...warning };
    case "overdue": return { label: "Overdue", ...error };
    case "issued": return { label: "Issued", tone: "info" };
    case "waived": return { label: "Waived" };
    case "cancelled": return { label: "Cancelled" };
    case "draft": return { label: "Draft" };
    default: return { label: "Status unavailable" };
  }
}

export function isPayable({ invoice }: InvoiceRow) {
  return invoice.balanceDue > 0 && !["cancelled", "draft"].includes(invoice.status);
}

export function supportsSingleInvoicePayment(row: InvoiceRow) {
  return !row.invoice.requiresOldestFirstPayment && isPayable(row);
}

export function PaymentDetails({ row, invoice, canViewSettlements, onViewInvoice }: {
  row: PaymentRow; invoice?: InvoiceRow; canViewSettlements: boolean; onViewInvoice: () => void;
}) {
  const { payment } = row;
  const money = (value: number) => invoice ? formatMoney(value, invoice.invoice.currency) : `${value.toLocaleString("en-NG")} (currency unavailable)`;
  return <div className="grid gap-3">
    <BalanceHighlight label={payment.status === "successful" || payment.status === "reconciled" ? "Amount received" : "Recorded amount"} value={money(payment.amountReceived)} detail={`${paymentChannel(payment)} · ${billingTime(payment.receivedAt, true)}`} badge={paymentBadge(payment)} />
    <WorkspaceDetail title="Payment reference" rows={[["Reference", payment.reference], ["Channel", paymentChannel(payment)], ...(payment.gatewayReference && payment.gatewayReference !== payment.reference ? [["Provider reference", payment.gatewayReference] as [string, string]] : []), ...(payment.payerName ? [["Payer", payment.payerName] as [string, string]] : [])]} />
    {payment.allocationSplit?.length ? <WorkspaceDetail title="Itemized receipt" description={`${applicationBadge(payment).label}. Amounts shown are from when the payment was applied.`}>
      <ul className="divide-y divide-ui-border text-sm">
        {payment.allocationSplit.map(line => <li className="py-2" key={line.invoiceId}>
          <p className="font-semibold">{line.invoiceNumber}</p>
          <p>Applied: {money(line.amountMinor / 100)}</p>
          {line.balanceAfterMinor !== undefined && <p>Balance after this payment: {invoice ? formatBillingMinor(line.balanceAfterMinor, invoice.invoice.currency) : money(line.balanceAfterMinor / 100)}</p>}
        </li>)}
      </ul>
    </WorkspaceDetail> : <WorkspaceDetail title="Invoice application" description={applicationBadge(payment).label} rows={payment.status === "reversed" ? undefined : [[`Applied to ${row.invoiceNumber}`, money(payment.amountApplied)], ["Unapplied", money(payment.unappliedAmount)]]} />}
    <WorkspaceDetail title="Related invoice">
      <div className="mb-2 flex items-center gap-2.5"><StudentStatusAvatar name={row.studentName} photoUrl={null} status="neutral" className="size-9" /><div className="min-w-0 text-xs"><p className="text-[15px] font-extrabold">{row.studentName}</p><p className="text-ui-fg-muted">{row.invoiceNumber} · {row.className} · {row.termName} · {row.sessionName}</p>{invoice && <p className="mt-1 font-bold">{formatMoney(invoice.invoice.balanceDue, invoice.invoice.currency)} currently due</p>}</div></div>
      {invoice && <button type="button" className={workspaceControlClass} onClick={onViewInvoice}>View invoice</button>}
    </WorkspaceDetail>
    <WorkspaceDetail title="Bank settlement" description="This payment record does not confirm that funds reached the bank.">
      {canViewSettlements && <Link className={workspaceControlClass} href="/billing/settlements">View settlement records</Link>}
    </WorkspaceDetail>
  </div>;
}

export function InvoiceDetails({ row, onRecord, onCreateLink, onPreviewAllocation, onReviewArrears, onPrint, onStatement, onNotifyGuardians, onWaiver, onSponsorPayment }: {
  row: InvoiceRow; onRecord?: () => void; onCreateLink?: () => void; onPreviewAllocation?: () => void; onReviewArrears?: () => void; onPrint?: () => void; onStatement?: () => void; onNotifyGuardians?: () => void; onWaiver?: () => void; onSponsorPayment?: () => void;
}) {
  const { invoice } = row;
  const money = (value: number) => formatMoney(value, invoice.currency);
  return <div className="grid gap-3">
    <BalanceHighlight label="Outstanding balance" value={money(invoice.balanceDue)} detail={`Due ${billingDate(invoice.dueDate, true)} · ${invoice.currency}`} badge={invoiceBadge(invoice)} />
    <WorkspaceDetail title={row.studentName} rows={[["Invoice", invoice.invoiceNumber], ["Class", row.className], ["Academic term", `${row.termName} · ${row.sessionName}`], ["Issued", invoice.status === "draft" ? "Not issued" : billingDate(invoice.issuedAt, true)]]} />
    <WorkspaceDetail title="Invoice breakdown" rows={[
      ...invoice.lineItems.filter(item => !item.isOptional || item.isSelected).map<[string, string]>(item => [item.label, money(item.amount)]),
      ["Discounts", money(invoice.discountAmount ? -invoice.discountAmount : 0)], ["Waivers", money(invoice.waiverAmount ? -invoice.waiverAmount : 0)], ["Net billed", money(invoice.totalAmount)], ["Payments applied", money(invoice.amountPaid)],
    ]} />
    {(onRecord || onCreateLink || onPreviewAllocation || onReviewArrears || onPrint || onStatement || onNotifyGuardians || onWaiver || onSponsorPayment) && <WorkspaceDetail title="Invoice actions">
      <div className="flex flex-wrap gap-2">
        {onRecord && <button type="button" className={workspacePrimaryClass} onClick={onRecord}>Record payment</button>}
        {onCreateLink && <button type="button" className={workspaceControlClass} onClick={onCreateLink}>Create payment link</button>}
        {onPreviewAllocation && <button type="button" className={workspaceControlClass} onClick={onPreviewAllocation}>Review fee allocation</button>}
        {onReviewArrears && <button type="button" className={workspaceControlClass} onClick={onReviewArrears}>Review documented arrears</button>}
        {onWaiver && <button type="button" className={workspaceControlClass} onClick={onWaiver}>Reduce invoice</button>}
        {onSponsorPayment && <button type="button" className={workspaceControlClass} onClick={onSponsorPayment}>Record sponsor payment</button>}
        {onPrint && <button type="button" className={workspaceControlClass} onClick={onPrint}>Print / Save PDF</button>}
        {onStatement && <button type="button" className={workspaceControlClass} onClick={onStatement}>View statement</button>}
        {onNotifyGuardians && <button type="button" className={workspaceControlClass} onClick={onNotifyGuardians}>Notify guardians</button>}
      </div>
    </WorkspaceDetail>}
  </div>;
}

function BalanceHighlight({ label, value, detail, badge }: { label: string; value: string; detail: string; badge: Badge }) {
  return <section aria-label={label} className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle p-3">
    <div className="min-w-0"><p className="text-xs text-ui-fg-muted">{label}</p><p className="my-1 break-words text-[32px] font-extrabold leading-none tracking-[-.05em] tabular-nums">{value}</p><p className="text-xs text-ui-fg-muted">{detail}</p></div>
    <StatusBadge {...badge} />
  </section>;
}
