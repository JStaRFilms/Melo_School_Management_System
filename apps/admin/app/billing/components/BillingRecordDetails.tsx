import Link from "next/link";
import type { MouseEventHandler } from "react";
import { InvoiceAddOns, StatusBadge, StudentStatusAvatar, WorkspaceActionRow, WorkspaceDetail, workspaceControlClass, workspaceIdentityLinkClass, workspacePrimaryClass, type UiStatusTone } from "@school/ui";
import type { ClassPaymentRow } from "./ClassBillingPayments";
import type { BillingDashboardData } from "../types";
import { paymentMethods } from "../constants";
import { formatBillingMinor, formatMoney } from "../utils";
import { useAuth } from "@/AuthProvider";
import { authorizedStudentProfileHref } from "../../admin/records/student-record-scope";

export type InvoiceRow = BillingDashboardData["invoices"][number];
export type PaymentRow = BillingDashboardData["payments"][number];
export type DisplayPaymentRow = PaymentRow | ClassPaymentRow;

export function scopedPaymentAmount(row: ClassPaymentRow) {
  const totals = new Map<string, number>();
  for (const { currency, amountMinor } of row.scopedAllocations) totals.set(currency, (totals.get(currency) ?? 0) + amountMinor);
  return [...totals].map(([currency, minor]) => formatBillingMinor(minor, currency)).join(" · ");
}

export function scopedApplicationBadge(row: ClassPaymentRow): Badge {
  return { label: row.payment.status === "reversed" ? "Reversed" : "Applied here" };
}

type Badge = { label: string; tone?: UiStatusTone; borderStyle?: "solid" | "dashed" | "dotted" };
const warning = { tone: "warning", borderStyle: "dashed" } as const;
const error = { tone: "error", borderStyle: "dotted" } as const;
const dateShort = new Intl.DateTimeFormat("en-NG", { day: "numeric", month: "short", timeZone: "Africa/Lagos" });
const dateFull = new Intl.DateTimeFormat("en-NG", { dateStyle: "medium", timeZone: "Africa/Lagos" });
const time = new Intl.DateTimeFormat("en-NG", { hour: "2-digit", minute: "2-digit", hourCycle: "h23", timeZone: "Africa/Lagos" });
export const billingDate = (timestamp: number, full = false) => (full ? dateFull : dateShort).format(timestamp);
export const billingTime = (timestamp: number, full = false) => `${billingDate(timestamp, full)} · ${time.format(timestamp)}${full ? " WAT" : ""}`;

export function paymentChannel(payment: DisplayPaymentRow["payment"]) {
  const method = paymentMethods.find(option => option.value === payment.paymentMethod)?.label ?? "Payment";
  const provider = payment.provider;
  if (payment.fundingSource === "sponsor") return `${method} · sponsor`;
  return !provider || provider === "manual" ? `${method} · manual` : `${provider === "paystack" ? "Paystack" : provider} · ${method.toLowerCase()}`;
}

export function paymentBadge(payment: DisplayPaymentRow["payment"]): Badge {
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

export function PaymentDetails({ row, invoice, invoices, canViewSettlements, onViewInvoice, onReverseManualPayment }: {
  row: DisplayPaymentRow; invoice?: InvoiceRow; invoices?: Map<string, InvoiceRow>; canViewSettlements: boolean;
  onViewInvoice: (id: string) => void; onReverseManualPayment?: () => void;
}) {
  const { provider, fundingSource, paymentMethod, status } = row.payment;
  const canReverse = onReverseManualPayment && (!provider || provider === "manual") && fundingSource !== "sponsor" &&
    paymentMethod !== "online" && (status === "successful" || status === "reconciled");
  const reversalAction = canReverse && <button type="button" className={`${workspaceControlClass} justify-self-start`}
    onClick={onReverseManualPayment}>Reverse manual payment</button>;
  if ("scopedAllocations" in row) return <div className="grid gap-3">
    <BalanceHighlight label={row.payment.status === "reversed" ? "Amount reversed here" : "Amount applied here"}
      value={scopedPaymentAmount(row)} detail={`${paymentChannel(row.payment)} · ${billingTime(row.payment.receivedAt, true)}`} badge={paymentBadge(row.payment)} />
    <PaymentReference payment={row.payment} />
    <WorkspaceDetail title="Itemized receipt" description="Only amounts applied to this class and term are shown.">
      <ul className="divide-y divide-ui-border text-sm">{row.scopedAllocations.map(line => <li key={line.invoiceId} className="py-2">
        <p className="break-words font-semibold">{line.invoiceNumber}</p>
        <p>{row.payment.status === "reversed" ? "Reversed" : "Applied"}: {formatBillingMinor(line.amountMinor, line.currency)}</p>
        {line.balanceAfterMinor !== undefined && <p>Balance after this payment: {formatBillingMinor(line.balanceAfterMinor, line.currency)}</p>}
      </li>)}</ul>
    </WorkspaceDetail>
    {row.scopedAllocations.map(line => <RelatedPaymentInvoice key={line.invoiceId} row={{ ...row, ...line }} invoice={invoices?.get(line.invoiceId)}
      onViewInvoice={invoices?.has(line.invoiceId) ? () => onViewInvoice(line.invoiceId) : undefined} />)}
    <SettlementDetail canViewSettlements={canViewSettlements} />
    {row.scopedAllocations.length === 1 && reversalAction}
  </div>;
  const { payment } = row;
  const money = (value: number) => invoice ? formatMoney(value, invoice.invoice.currency) : `${value.toLocaleString("en-NG")} (currency unavailable)`;
  return <div className="grid gap-3">
    <BalanceHighlight label={payment.status === "successful" || payment.status === "reconciled" ? "Amount received" : "Recorded amount"} value={money(payment.amountReceived)} detail={`${paymentChannel(payment)} · ${billingTime(payment.receivedAt, true)}`} badge={paymentBadge(payment)} />
    <PaymentReference payment={payment} />
    {payment.allocationSplit?.length ? <WorkspaceDetail title="Itemized receipt" description={`${applicationBadge(payment).label}. Amounts shown are from when the payment was applied.`}>
      <ul className="divide-y divide-ui-border text-sm">
        {payment.allocationSplit.map(line => <li className="py-2" key={line.invoiceId}>
          <p className="font-semibold">{line.invoiceNumber}</p>
          <p>Applied: {money(line.amountMinor / 100)}</p>
          {line.balanceAfterMinor !== undefined && <p>Balance after this payment: {invoice ? formatBillingMinor(line.balanceAfterMinor, invoice.invoice.currency) : money(line.balanceAfterMinor / 100)}</p>}
        </li>)}
      </ul>
    </WorkspaceDetail> : <WorkspaceDetail title="Invoice application" description={applicationBadge(payment).label} rows={payment.status === "reversed" ? undefined : [[`Applied to ${row.invoiceNumber}`, money(payment.amountApplied)], ["Unapplied", money(payment.unappliedAmount)]]} />}
    <RelatedPaymentInvoice row={row} invoice={invoice} onViewInvoice={invoice ? () => onViewInvoice(payment.invoiceId) : undefined} />
    <SettlementDetail canViewSettlements={canViewSettlements} />
    {reversalAction}
  </div>;
}

function PaymentReference({ payment }: { payment: DisplayPaymentRow["payment"] }) {
  return <WorkspaceDetail title="Payment reference" rows={[["Reference", payment.reference], ["Channel", paymentChannel(payment)],
    ...(payment.gatewayReference && payment.gatewayReference !== payment.reference ? [["Provider reference", payment.gatewayReference] as [string, string]] : []),
    ...("payerName" in payment && payment.payerName ? [["Payer", payment.payerName] as [string, string]] : [])]} />;
}

function RelatedPaymentInvoice({ row, invoice, onViewInvoice }: { row: Pick<PaymentRow, "studentName" | "invoiceNumber" | "className" | "termName" | "sessionName">; invoice?: InvoiceRow; onViewInvoice?: () => void }) {
  return <WorkspaceDetail title="Related invoice">
    <div className="mb-2 flex items-center gap-2.5"><StudentStatusAvatar name={row.studentName} photoUrl={null} status="neutral" className="size-9" /><div className="min-w-0 text-xs"><p className="text-[15px] font-extrabold">{row.studentName}</p><p className="text-ui-fg-muted">{row.invoiceNumber} · {row.className} · {row.termName} · {row.sessionName}</p>{invoice && <p className="mt-1 font-bold">{formatMoney(invoice.invoice.balanceDue, invoice.invoice.currency)} currently due</p>}</div></div>
    {onViewInvoice && <button type="button" className={workspaceControlClass} onClick={onViewInvoice}>View invoice</button>}
  </WorkspaceDetail>;
}

function SettlementDetail({ canViewSettlements }: { canViewSettlements: boolean }) {
  return <WorkspaceDetail title="Bank settlement" description="This payment record does not confirm that funds reached the bank.">
    {canViewSettlements && <Link className={workspaceControlClass} href="/billing/settlements">View settlement records</Link>}
  </WorkspaceDetail>;
}

export function InvoiceDetails({ row, onToggleAddOn, onRecord, onCreateLink, onPreviewAllocation, onReviewArrears, onPrint, onStatement, onNotifyGuardians, onWaiver, onSponsorPayment, onCancelBill }: {
  row: InvoiceRow; onToggleAddOn?: (id: string, selected: boolean) => Promise<string | void>; onRecord?: () => void; onCreateLink?: () => void; onPreviewAllocation?: () => void; onReviewArrears?: () => void; onPrint?: MouseEventHandler<HTMLButtonElement>; onStatement?: MouseEventHandler<HTMLButtonElement>; onNotifyGuardians?: () => void; onWaiver?: () => void; onSponsorPayment?: () => void; onCancelBill?: () => void;
}) {
  const { invoice } = row;
  const { workspaceAccess, selectedSchoolId } = useAuth();
  const studentHref = workspaceAccess?.state === "ready" && workspaceAccess.branch.schoolId === invoice.schoolId
    ? authorizedStudentProfileHref(workspaceAccess, Boolean(selectedSchoolId), {
      schoolId: invoice.schoolId, studentId: invoice.studentId, classId: invoice.classId, sessionId: invoice.sessionId, termId: invoice.termId,
    }) : undefined;
  const money = (value: number) => formatMoney(value, invoice.currency);
  const canChangeAddOns = onToggleAddOn && !invoice.revokedAt && ["issued", "overdue", "partially_paid"].includes(invoice.status);
  const addOns = invoice.lineItems.filter(item => item.isOptional);
  return <div className="grid gap-3">
    <BalanceHighlight label="Outstanding balance" value={money(invoice.balanceDue)} detail={`Due ${billingDate(invoice.dueDate, true)} · ${invoice.currency}`} badge={invoiceBadge(invoice)} onRecord={onRecord} />
    <WorkspaceDetail title={row.studentName} titleContent={studentHref && <Link className={workspaceIdentityLinkClass} href={studentHref}>{row.studentName}</Link>} rows={[["Invoice", invoice.invoiceNumber], ["Class", row.className], ["Academic term", `${row.termName} · ${row.sessionName}`], ["Issued", invoice.status === "draft" ? "Not issued" : billingDate(invoice.issuedAt, true)]]} />
    <WorkspaceDetail title="Invoice breakdown" rows={[
      ...invoice.lineItems.filter(item => !item.isOptional || item.isSelected !== false).map<[string, string]>(item => [item.label, money(item.amount)]),
      ["Discounts", money(invoice.discountAmount ? -invoice.discountAmount : 0)], ["Waivers", money(invoice.waiverAmount ? -invoice.waiverAmount : 0)], ["Net billed", money(invoice.totalAmount)], ["Payments applied", money(invoice.amountPaid)],
    ]} />
    {onToggleAddOn && addOns.length > 0 && <div className="rounded-xl border border-ui-border bg-ui-surface p-3">
      <InvoiceAddOns key={invoice._id} onChange={onToggleAddOn} disabled={!canChangeAddOns} items={addOns.map(item => ({
        id: item.id, label: item.label, price: money(item.amount), selected: item.isSelected !== false,
        blockedReason: !canChangeAddOns ? undefined : item.amount < 0 ? "This add-on can’t be changed here."
          : item.isSelected !== false && Math.round(item.amount * 100) > Math.round(invoice.balanceDue * 100)
            ? (invoice.amountPaid > 0 ? "Removing this would make the bill less than the amount already paid."
              : "Removing this would make the bill less than its discounts and waivers.") : undefined,
      }))} />
      {!canChangeAddOns && <p className="mt-1 text-xs text-ui-fg-muted">Add-ons can only be changed on open bills.</p>}
    </div>}
    {(onCreateLink || onPreviewAllocation || onReviewArrears || onPrint || onStatement || onNotifyGuardians || onWaiver || onSponsorPayment || onCancelBill) && <WorkspaceDetail title="Invoice actions">
      <div className="divide-y divide-ui-border">
        {(onCreateLink || onPreviewAllocation || onSponsorPayment) && <div role="group" aria-label="Payments" className="py-2">
          <h4 className="px-2.5 text-xs font-bold text-ui-fg-muted">Payments</h4>
          {onCreateLink && <WorkspaceActionRow title="Create payment link" description="Make a link someone can use to pay this invoice online." onSelect={onCreateLink} />}
          {onPreviewAllocation && <WorkspaceActionRow title="See where a payment would go" description="Preview which charges a payment would cover. No payment is recorded." onSelect={onPreviewAllocation} />}
          {onSponsorPayment && <WorkspaceActionRow title="Record sponsor payment" description="Record money received from a sponsor, then choose which charges it covers." onSelect={onSponsorPayment} />}
        </div>}
        {(onReviewArrears || onWaiver || onCancelBill) && <div role="group" aria-label="Balance" className="py-2">
          <h4 className="px-2.5 text-xs font-bold text-ui-fg-muted">Balance</h4>
          {onReviewArrears && <WorkspaceActionRow title="Add past-due fees" description="Record older unpaid fees from the school’s records that haven’t already been billed." onSelect={onReviewArrears} />}
          {onWaiver && <WorkspaceActionRow title="Reduce this invoice" description="Review a discount or waiver before it’s applied." onSelect={onWaiver} />}
          {onCancelBill && <WorkspaceActionRow title="Cancel bill" description="Review cancellation for a bill entered by mistake." onSelect={onCancelBill} />}
        </div>}
        {onNotifyGuardians && <div role="group" aria-label="Family" className="py-2">
          <h4 className="px-2.5 text-xs font-bold text-ui-fg-muted">Family</h4>
          <WorkspaceActionRow title="Send a payment reminder" description="Review the message and recipients before sending." onSelect={onNotifyGuardians} />
        </div>}
        {(onPrint || onStatement) && <div role="group" aria-label="Documents" className="py-2">
          <h4 className="px-2.5 text-xs font-bold text-ui-fg-muted">Documents</h4>
          {onPrint && <WorkspaceActionRow title="Print / Save PDF" description="Open a printable copy of this invoice." onSelect={onPrint} />}
          {onStatement && <WorkspaceActionRow title="View statement" description="See the student’s invoices and payments together." onSelect={onStatement} />}
        </div>}
      </div>
    </WorkspaceDetail>}
  </div>;
}

function BalanceHighlight({ label, value, detail, badge, onRecord }: { label: string; value: string; detail: string; badge: Badge; onRecord?: () => void }) {
  return <section aria-label={label} className="flex flex-wrap items-center justify-between gap-2 rounded-[14px] border border-ui-border bg-ui-surface-subtle p-3">
    <div className="min-w-0"><p className="text-xs text-ui-fg-muted">{label}</p><p className="my-1 break-words text-[32px] font-extrabold leading-none tracking-[-.05em] tabular-nums">{value}</p><p className="text-xs text-ui-fg-muted">{detail}</p></div>
    <div className="flex flex-wrap items-center gap-2"><StatusBadge {...badge} />
      {onRecord && <button type="button" className={workspacePrimaryClass} onClick={onRecord}>Record payment</button>}
    </div>
  </section>;
}
